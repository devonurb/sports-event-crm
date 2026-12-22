# Roadmap de Implementação

**Versão:** 0.1 (rascunho) · Relacionado: [PRD](01-PRODUCT/PRD.md), [SPORTS-ENGINE](02-ARCHITECTURE/SPORTS-ENGINE.md),
[DATABASE](03-DATABASE/DATABASE.md), [API](04-API/API-SPECIFICATION.md), [RBAC](05-SECURITY/RBAC.md),
[SECURITY-LGPD](05-SECURITY/SECURITY-LGPD.md)

Este documento transforma a especificação em entregas executáveis. Referências "Arquitetura §N" apontam para o documento de arquitetura e visão de produto v1.0 que deu origem a
esta especificação (ainda não versionado neste repositório). Cada tarefa tem um ID (`S3-04`) para ser citado em
commits, branches e pull requests; as caixas são marcadas conforme o trabalho avança.

## 1. Premissas

| Premissa | Valor | Se mudar |
|---|---|---|
| Sprint | 2 semanas | — |
| Equipe | 3 pessoas desenvolvendo (2 full-stack, 1 backend com foco em pagamentos e dados), com apoio pontual de design, jurídico e QA | Com 2 pessoas, some ~50% ao prazo; com 5, os sprints S6 a S9 podem andar em paralelo, mas S0 a S2 não encurtam |
| Gateway de pagamento | **Asaas** (ADR-0026); conta sandbox pendente | Sem a conta sandbox, o S6 roda só com o adaptador falso |
| Modelo de recebimento | Decidido até o fim do S5 (PRD Q2) | Afeta ledger, repasses e contrato |
| Ferramentas de IA | Usadas na implementação, sempre com revisão humana e testes; os documentos de especificação são o contrato que elas seguem | — |

Prazo estimado do MVP: **11 sprints (~22 semanas)** a partir do início do S0, incluindo endurecimento e piloto.
É uma estimativa de planejamento, não um compromisso: será recalibrada ao fim do S2 com a velocidade real.

## 2. Marcos

| Marco | Sprint | Critério |
|---|---|---|
| **M1 — Fundação** | fim do S2 | Login com MFA, organizações, equipe, RBAC e isolamento entre organizações funcionando e testados |
| **M2 — Evento gratuito real** | fim do S5 | Um organizador piloto publica um evento **gratuito** e recebe inscrições reais, com check-in por lista exportada |
| **M3 — Primeira venda em sandbox** | fim do S6 | Fluxo Pix e cartão de ponta a ponta no sandbox do gateway, com webhooks e ledger |
| **M4 — MVP completo** | fim do S9 | Todos os requisitos `M` do PRD implementados; roteiro de aceite do PRD §8 verde em homologação |
| **M5 — Lançamento** | fim do S10 | Checklist de lançamento (SECURITY-LGPD §15) completo; primeiro evento pago de um organizador piloto |

**[Decisão]** O M2 coloca um evento **gratuito** em produção antes de existir pagamento. Isso valida com usuários reais
o motor de modalidades, o formulário, o fluxo de inscrição e a operação do organizador cinco sprints antes do
lançamento, sem o risco financeiro. Eventos gratuitos não exigem verificação da organização (PRD RF02).

## 3. Definição de pronto (todas as tarefas)

Uma tarefa só está pronta quando:

- [ ] O código está em `main` por pull request revisado (CODEOWNERS nos módulos críticos, SECURITY-LGPD §12.3).
- [ ] Testes unitários e de integração cobrem o comportamento descrito no critério de aceite; CI verde.
- [ ] Todo endpoint novo tem `@RequirePermission` ou `@Public`, contrato em Zod, aparece no OpenAPI e tem teste de
      acesso cruzado entre organizações.
- [ ] Toda tabela nova com `organization_id` tem RLS habilitada e forçada na migração.
- [ ] Toda coluna nova com dado pessoal está no inventário (`docs/privacy/processing-activities.yaml`).
- [ ] Ações sensíveis geram auditoria; logs não contêm dados pessoais (teste de redação verde).
- [ ] Telas novas funcionam em 360 px e passam na verificação automática de acessibilidade (axe).
- [ ] Documentação afetada atualizada no mesmo pull request.

## 4. Sprints do MVP

### S0 — Esqueleto do projeto  ✅ concluído em 2026-12-14

**Objetivo:** qualquer pessoa clona, sobe tudo com um comando e roda os testes; o CI já barra os erros mais caros.

| ID | Tarefa | Ref. |
|---|---|---|
| S0-01 | Monorepo `pnpm` + Turborepo: `apps/api` (NestJS), `apps/web` (Vite + React + TS), `apps/worker`, `packages/{validation,shared-types,api-client,sport-configurations,design-system}` | Arquitetura §4 |
| S0-02 | `docker-compose`: PostgreSQL 16, Redis, MinIO (S3), Mailpit | |
| S0-03 | Prisma com o `schema.prisma` atual; primeira migração; papéis de banco `app_user`, `app_worker`, `app_public`, `migrator` | DATABASE §8 |
| S0-04 | Migração SQL de RLS + teste de CI que falha se tabela com `organization_id` não tiver RLS forçada | DATABASE §8.2 |
| S0-05 | Interceptor de transação com `set_config('app.organization_id')` e cliente Prisma por requisição | DATABASE §8.1 |
| S0-06 | Formato de erro Problem Details, `requestId`, logs JSON com redação automática + teste de redação | API §2.3, §2.7; SECURITY-LGPD §12.1 |
| S0-07 | Pipeline Zod → validação (`nestjs-zod`) → OpenAPI 3.1 → cliente tipado | API §13 |
| S0-08 | CI: typecheck, lint (com regras de segurança), testes, `gitleaks`, `osv-scanner`, CodeQL, build de imagens, actions fixadas por SHA | SECURITY-LGPD §12.3 |
| S0-09 | Gerador de UUID v7, utilitário de dinheiro em centavos (`Money`) com testes de arredondamento | PRD §7.3 |
| S0-10 | `docs/adr/` com as decisões já tomadas nos documentos (uma ADR por **[Decisão]**) | |

**Aceite:** `pnpm i && docker compose up -d && pnpm test` passa em máquina limpa; um pull request com tabela sem RLS,
com segredo no código ou com dependência vulnerável conhecida é bloqueado pelo CI.

**Notas de entrega do S0:**

- S0-02: MinIO substituído por SeaweedFS, porque a imagem pública do MinIO não está mais disponível (ADR-0014).
- S0-08: imagens Docker fixadas por digest. As actions do GitHub estão por tag; o Renovate (`helpers:pinGitHubActionDigests`)
  as fixa por SHA no primeiro pull request dele. **Pendente:** ativar o app do Renovate no repositório.
- S0-08: o `docker-compose`, o build das imagens e os jobs de gitleaks, osv-scanner e CodeQL foram escritos mas só
  rodam de fato no primeiro CI do GitHub; o pacote de produção (`pnpm deploy`) foi verificado localmente.
- Dependências: Vitest subiu para 4.1 e há três overrides de segurança em dependências de ferramentas (ADR-0013).

### S1 — Identidade e sessão ✅

| ID | Tarefa | Ref. |
|---|---|---|
| S1-01 | Cadastro, verificação de e-mail, login, logout; Argon2id; verificação de senha vazada | PRD RF08; SECURITY-LGPD §7.2 |
| S1-02 | Sessão em cookie `__Host-sid`, expiração deslizante, revogação, lista de sessões | API §3.1 |
| S1-03 | CSRF double-submit + checagem de `Origin` | API §3.1 |
| S1-04 | Recuperação de senha (resposta sempre `202`, encerra sessões) | |
| S1-05 | MFA TOTP: configuração, ativação, códigos de recuperação, verificação e step-up (`STEP_UP_REQUIRED`) | RBAC §6 |
| S1-06 | Limites de requisição de login com bloqueio progressivo (Redis) | API §2.8 |
| S1-07 | Serviço de auditoria (`audit_logs` somente-inserção) e primeiros eventos (login, MFA, sessões) | RBAC §10 |
| S1-08 | Web: telas de login, cadastro, MFA, recuperação; cliente HTTP com CSRF e tratamento de `STEP_UP_REQUIRED` | |
| S1-09 | E-mail transacional por outbox + worker (Mailpit em desenvolvimento) | DATABASE §6.1 |

**Aceite:** sessão sem MFA não executa ação marcada `MFA`; 6ª tentativa de login errada em 15 min é bloqueada; nenhum
token aparece em log; teste de CSRF recusa requisição sem cabeçalho.

**Notas de entrega do S1:**

- Aceite coberto por testes de integração: `STEP_UP_REQUIRED`/`MFA_REQUIRED` em ação marcada; 6ª tentativa → `429`
  com `Retry-After`; logs capturados em nível `trace` sem senha, token, cookie ou e-mail; POST sem `X-CSRF-Token` → `403`.
- S1-01: verificação de senha vazada via HIBP (k-anonimato) falha aberta; limites de login no Redis falham fechado
  (ADR-0017). O HIBP real não foi exercitado no ambiente de desenvolvimento (sem rede): testado com servidor falso.
- S1-02/03: decisões de sessão e CSRF na ADR-0019. `GET /auth/csrf` e `POST /auth/verify-email/resend` foram acrescentados.
- S1-05: segredo TOTP cifrado com o keyring da plataforma (`ENCRYPTION_KEYS`), código não reutilizável, 10 códigos de
  recuperação de uso único.
- S1-09: outbox com segredo selado e entrega pelo menos uma vez (ADR-0018). O envio SMTP real (Mailpit) não foi
  testado ponta a ponta neste ambiente; o despacho, as novas tentativas e a concorrência entre workers são.
- `GET /account` devolve `organizations[].slug` provisório (prefixo de código em minúsculas) até o S2 criar o slug.
- Falta: job de limpeza de sessões e tokens expirados (entra com as filas no S3).

### S2 — Organizações e RBAC  → **M1** ✅

| ID | Tarefa | Ref. |
|---|---|---|
| S2-01 | Organizações: cadastro PF/PJ com validação de CPF/CNPJ, `document_enc` + `document_hash`, chave de dados (DEK) por organização no KMS | PRD RF01; SECURITY-LGPD §7.1 |
| S2-02 | Catálogo de permissões em código + sincronização com a tabela; papéis padrão criados com a organização | RBAC §3, §4 |
| S2-03 | Convites, aceite pelo e-mail convidado, troca de papel, revogação; regras R1–R8 | RBAC §4.2 |
| S2-04 | Guards: `SessionGuard`, `TenantGuard` (rota), `PermissionGuard`, `EventScopePolicy`, decorators `@RequirePermission`, `@Resource`, `@Public` | RBAC §9 |
| S2-05 | Cache de permissões efetivas com `permissions_version` | RBAC §9.3 |
| S2-06 | Teste de cobertura de rotas, gerador do teste de matriz a partir de `default-roles.ts`, harness de acesso cruzado reutilizável | RBAC §11 |
| S2-07 | Papéis personalizados | PRD RF06 (S) |
| S2-08 | Web: layout do painel (AppSidebar, AppHeader, OrganizationSwitcher), equipe e papéis, `useCan` | Arquitetura §9 |
| S2-09 | Aceite do DPA no cadastro da organização | SECURITY-LGPD §2 |

**Aceite (M1):** usuário de outra organização recebe `404` em todos os endpoints existentes; Administrador não
consegue atribuir Proprietário nem criar papel com `roles.manage`; revogar um membro derruba a próxima requisição dele.

**Notas de entrega do S2:**

- Aceite coberto por `apps/api/test/int/rbac.int.test.ts`: a lista de rotas de organização é lida dos metadados do Nest
  (`listOrganizationRoutes`), então rota nova entra sozinha no teste de acesso cruzado (membro de outra organização →
  `404` em todas) e na matriz gerada de `default-roles.ts` (cada papel recebe `403` exatamente onde não tem a
  permissão). Escalada (R2, R3, R4), R8, revogação, troca de papel, papel personalizado (R5), If-Match, suspensão
  (`423`), MFA/step-up e escopo de evento também têm teste; R1 é coberta em unidade (pela API, R2/R4 barram antes).
- S2-01: a KEK é local (keyring da plataforma) atrás de uma interface; o KMS de nuvem fica para quando a conta existir
  (ADR-0021). CNPJ alfanumérico já aceito.
- S2-03: o token do convite leva o id da organização (ADR-0020); aceite em `POST /account/invitations/accept` com o
  token no corpo (a especificação previa o token na rota).
- S2-04: `@Resource` (carregador de recurso) fica para o S3, com a primeira rota de recurso de evento; a política
  `assertEventAccess` e o modo `event: 'fromParam'` já existem e são testados.
- S2-05: cache por versão, sem invalidação explícita (ADR-0022). R7: as sessões são da pessoa; revogar corta o acesso
  à organização na requisição seguinte, sem encerrar as sessões (texto do RBAC ajustado).
- S2-08: painel em `/o/{slug}` (menu, cabeçalho, seletor de organização), criação da organização com DPA, equipe,
  papéis e aceite de convite em `/convite`. Seleção de eventos no convite entra no S3, junto com a lista de eventos;
  os componentes ficaram em `apps/web` e passam ao `packages/design-system` quando houver um segundo consumidor.
- Falta: texto definitivo do DPA (jurídico; a versão é `DPA_VERSION` em `@crm/shared-types`).

### S3 — Eventos e motor de modalidades ✅

| ID | Tarefa | Ref. |
|---|---|---|
| S3-01 | Pacote do motor: gramática Zod (`Rule`, `TeamRule`), `evaluate` com motivos, cálculo de idade (`EVENT_DATE`, `YEAR_END`, `FIXED_DATE`) | SPORTS-ENGINE §4–5 |
| S3-02 | Verificações de estrutura (sobreposição, buracos, inalcançável, capacidade) | SPORTS-ENGINE §5.3 |
| S3-03 | Geradores (`ageBands`) e testes por propriedade (fast-check) | SPORTS-ENGINE §9.1, §11 |
| S3-04 | Eventos: CRUD, ciclo de vida, slug, fuso, `ETag`/`If-Match` | PRD RF11–RF12; API §2.6 |
| S3-05 | Divisões e categorias com versões imutáveis; edição com inscrições cria versão nova | SPORTS-ENGINE §7 |
| S3-06 | Campos personalizados com classe de dado, finalidade e `usableInRules` | PRD RF21 |
| S3-07 | Modelos: corrida de rua e jiu-jitsu (futsal e triathlon no S4) | SPORTS-ENGINE §9 |
| S3-08 | "Testar perfil" | PRD RF22 |
| S3-09 | Web: criação de evento a partir de modelo, editor de divisão (Quem pode / Categorias / Vagas e preço), painel de verificação | SPORTS-ENGINE §10 |

**Aceite:** a corrida 5/10 km com faixas de 5 em 5 anos é criada pelo modelo em menos de 5 min; todo perfil de teste
cai em exatamente uma faixa; regra com campo de saúde é recusada; categoria editada após uma inscrição de teste gera
versão 2 e a inscrição continua na 1.

**Notas de entrega do S3:**

- Aceite coberto por `apps/api/test/int/events.int.test.ts`: a corrida 5/10 km sai do modelo `corrida-5k-10k` sem
  nenhum problema de verificação, e perfis de teste (inclusive aniversário no dia da prova e 80+) caem em exatamente
  uma faixa e uma categoria geral; a propriedade "cada perfil elegível cai em uma faixa" também é testada no motor com
  fast-check. Regra com campo de saúde → `422 HEALTH_FIELD`; categoria editada após inscrição de teste → versão 2, e a
  inscrição segue na 1 (o banco recusa alterar a 1). No painel, criar pelo modelo é um formulário de uma tela.
- S3-01 a S3-03: motor em `@crm/sport-engine`, usado pela API e pelo web (ADR-0023). Verificação por amostragem
  determinística (até 50 mil perfis), com exemplo do perfil que mostra a sobreposição.
- S3-04: publicar, pausar e cancelar ficam no S4 (S4-04), com lotes e inventário. Vagas do S3 são só números
  declarados (evento, divisão, categoria); o inventário nasce no S4-01. Duplicar evento (RF13) fica para depois do
  S5-02, porque exige `Idempotency-Key`. `@Resource` não foi necessário: rotas de evento usam `event: 'fromParam'` e
  carregam com o contexto de tenant (fora do escopo → `404`).
- S3-05: versões editadas no lugar até a primeira inscrição (ADR-0024).
- S3-07: modelos servidos do código, não de `sport_templates` (ADR-0023).
- S3-09: datas digitadas no fuso do evento. O editor de regra simples cobre "todas as condições"; regras com "ou" ou
  "não" aparecem e são editadas como JSON. Preço da aba "Vagas e preço" entra com os lotes no S4.
- Seleção de eventos no convite (pendência do S2) continua pendente: entra com a tela de equipe do S4.

### S4 — Preços, documentos e página pública

| ID | Tarefa | Ref. |
|---|---|---|
| S4-01 | Lotes por período/quantidade e regra de lote vigente; inventário criado para evento, divisão, categoria e lote | PRD RF24; DATABASE §5 |
| S4-02 | Cupons (percentual, fixo, limites, divisões, validade) e cortesias com limite | PRD RF26–RF27 |
| S4-03 | Documentos versionados com hash do conteúdo | PRD RF67 |
| S4-04 | Publicação com validação (RF14), pausa/retomada, situação calculada das inscrições | PRD §5.2.1 |
| S4-05 | API pública: evento, disponibilidade em faixas, formulário, documento, elegibilidade, cotação; cache | API §4 |
| S4-06 | Modelos de futsal (equipe) e triathlon (revezamento) | SPORTS-ENGINE §9.3–9.4 |
| S4-07 | Web: página pública do evento (SSR ou pré-renderização para SEO e cache), lotes e cupons no painel | |
| S4-08 | Auditoria de preços, lotes e cupons com antes/depois | PRD RF28 |
| S4-09 | **Decisão do gateway (PRD Q1)** registrada em ADR, com conta sandbox criada | |

**Aceite:** evento não publica sem regulamento e termo; a cotação aplica lote e cupom corretamente nos casos da tabela
de testes (inclui arredondamento por item); a página pública responde em < 200 ms com cache e não expõe números exatos
de vagas.

**Notas da execução (S4):**

- Aceite coberto por `apps/api/test/int/pricing.int.test.ts`: publicar sem lote, regulamento, termo e aviso de
  privacidade volta `422` com a lista; a cotação de 99,99 com cupom de 10% e taxa de 3,33% dá 90,00 + 3,00 por item
  (desconto para baixo, taxa para cima), com categoria de preço próprio e item fora do cupom na mesma tabela (mais 10
  casos no teste unitário de `pricing.ts`); a segunda leitura da página vem do Redis em < 200 ms, e o corpo não tem
  `capacity`, `quantity`, `sold`, `reserved` nem `remaining` — vagas só em faixas.
- S4-01: inventário (`inventory`) sincronizado na mesma transação de toda gravação que muda capacidade (evento,
  divisão, categoria, lote); capacidade abaixo do já reservado/vendido → `CAPACITY_BELOW_USED`. Preço próprio da
  categoria de inscrição (`priceOverride`) entrou na API de estrutura.
- S4-02: cortesias só têm o limite por evento (`courtesyLimit`); emitir cortesia chega com a inscrição manual (S5). Limite
  de usos por pessoa do cupom é conferido no pedido (S5), quando há identidade.
- S4-03: documentos em Markdown; upload de PDF fica para quando houver armazenamento de arquivos no fluxo.
- S4-04: avisos aos inscritos ao pausar ou mudar o evento (RF15) chegam com as inscrições (S5).
- S4-05: superfície pública sem o papel `app_public` (ADR-0025).
- S4-07: página pública renderizada no cliente em `/e/:slug`; pré-renderização para SEO fica para quando houver CDN
  (ADR-0025). Seleção de eventos no convite segue pendente.
- S4-09: gateway **Asaas** (ADR-0026). Conta sandbox: a criar pelo responsável da conta; a chave entra como segredo do
  ambiente no início do S6, junto com a liberação de rede para a API e a documentação do Asaas. Itens marcados
  "[confirmar no sandbox]" no ADR viram a primeira tarefa do S6-01.

### S5 — Inscrição e pedido (sem pagamento)  → **M2**

| ID | Tarefa | Ref. |
|---|---|---|
| S5-01 | Criar pedido: transação única com validação, participantes (sem sobrescrita), elegibilidade, duplicidade, preço, reservas ordenadas, inscrições `PENDING`, aceites | API §4.1, §4.3 |
| S5-02 | Idempotência (`idempotency_keys`) para todas as rotas que a exigem | API §2.5 |
| S5-03 | Menores e responsáveis (`guardianships`), autorização para menores de 12 anos | SECURITY-LGPD §5 |
| S5-04 | Inscrição de equipe: membros, capitão, comissão técnica, regras de equipe, prazo de complemento | SPORTS-ENGINE §8 |
| S5-05 | Pedidos de valor zero confirmados na hora; códigos de inscrição por evento; `checkinToken` | PRD RF38, RF62 |
| S5-06 | Job de expiração de reservas (`SKIP LOCKED`) | DATABASE §5.3 |
| S5-07 | E-mails: pedido criado, inscrição confirmada com QR | PRD RF58 |
| S5-08 | Lista de inscrições no painel com projeções e exportação básica de participantes (MFA, colunas, expiração) | RBAC §5 |
| S5-09 | Web: fluxo de inscrição (divisão → participantes → categorias elegíveis → campos → aceites → revisão), mobile first, WCAG AA | PRD RF29 |
| S5-10 | Teste de carga: 2.000 tentativas simultâneas por 100 vagas → exatamente 100 reservas | PRD RNF02 |
| S5-11 | Deploy de produção mínimo (TLS, backups, alertas básicos) para o piloto gratuito | SECURITY-LGPD §12.2, §12.5 |
| S5-12 | **Decisão do modelo de recebimento (PRD Q2)** registrada em ADR | |

**Aceite (M2):** um organizador piloto publica um evento gratuito real; inscrições de adulto, de menor com
responsável e de equipe funcionam; o teste de carga não vende acima da capacidade; o organizador exporta a lista de
inscritos para o dia do evento.

**Notas da execução (S5):**

- S5-01/02: `apps/api/test/int/orders.int.test.ts` cobre pedido pago (preço do servidor, reservas, código, aceites,
  cifragem do documento, e-mail), replay idempotente, chave reaproveitada com outro corpo (`422`) e ausente (`400`).
  Ordem da transação e regras fechadas no ADR-0027 (linha do evento primeiro; duplicidade depois dela).
- S5-03: menor exige responsável maior no pedido (inscrito ou em `people[]`), que aceita por ele; menor de 12 sem a
  autorização publicada → pedido recusado. Comprador e comissão técnica com 18 anos ou mais.
- S5-04: equipe ocupa uma vaga, um capitão; regra não atendida antes do prazo marca `TEAM_INVALID`; complemento pelo
  link do pedido (API §4.1.1).
- S5-05: pedido de valor zero confirmado na transação, reservas convertidas em venda; código `PREFIXO-000000` por
  evento a partir de um início aleatório; `checkinToken` só aparece em inscrição confirmada.
- S5-06: worker chama `crm_expire_orders(200)` a cada 30 s (`RESERVATION_EXPIRY_INTERVAL_MS`), em lotes até esvaziar;
  devolve vagas e usos de cupom.
- S5-07: e-mails `order_created` e `registration_confirmed`; o QR vai como imagem embutida (`cid:`), com o token só no
  anexo; link do pedido em `/pedido#token=…`.
- S5-08: lista no painel com projeções do RBAC §5 e busca por CPF só inteiro (hash); exportação CSV síncrona, sem
  arquivo guardado, até existir armazenamento (ADR-0027).
- S5-09: `/e/:slug/inscricao` em uma coluna, alvos de toque de 44 px, rótulos em todos os campos, resumo de erros que
  recebe o foco; `/pedido` consulta a cada 10 s enquanto aguarda pagamento e mostra o QR; `/o/:org/eventos/:id/inscricoes`
  no painel. Auditoria WCAG manual com leitor de tela fica para antes do piloto.
- S5-10: `ORDER_LOAD_TEST=1` na suíte de integração. 2.000 pedidos simultâneos para 100 vagas → exatamente 100
  reservas e 100 códigos distintos, em cerca de 20 s numa máquina de desenvolvimento; o excesso no pool vira `503` com
  `Retry-After` (antes, `500`), e o cliente repete com a mesma chave. Não roda a cada push.
- S5-12: a plataforma recebe e repassa ao organizador em 2 dias úteis contados da disponibilidade do valor
  (ADR-0028). Riscos regulatórios e fiscais listados no ADR para o jurídico antes do primeiro evento pago.
- S5-11: Vercel (web estática, API como função em gru1, jobs do worker após cada escrita e por cron) + Neon PG16 em sa-east-1 com papéis sem BYPASSRLS; migrações no build como `crm_migrator`. Redis via Upstash. Pendente: SMTP (Resend), backups/alertas e plano Pro antes de eventos pagos. Ver `docs/DEPLOY.md`.

### S6 — Pagamentos  → **M3**

| ID | Tarefa | Ref. |
|---|---|---|
| S6-01 | Interface `PaymentProvider` (criar cobrança Pix, cobrar cartão tokenizado, reembolsar, consultar, validar webhook) + adaptador do gateway escolhido + adaptador falso para testes | API §4.2, §8 |
| S6-02 | Iniciar pagamento Pix e cartão; tokenização no navegador; 3DS quando aplicável | PRD RF42 |
| S6-03 | Endpoint de webhook: assinatura sobre corpo bruto, gravação em `payment_provider_events`, resposta rápida | API §8 |
| S6-04 | Processador: máquina de estados do pagamento, conversão de reservas, confirmação das inscrições, histórico, outbox | DATABASE §6.1 |
| S6-05 | Ledger: lançamentos de pagamento aprovado e liquidação, trigger de soma zero | DATABASE §7 |
| S6-06 | Casos difíceis: webhook duplicado e fora de ordem, aprovado após expiração (re-reserva ou reembolso automático), pagamento duplicado | PRD RF44–RF45 |
| S6-07 | Web: etapa de pagamento, tela "processando" com consulta periódica, página do pedido por `publicToken` | |
| S6-08 | Verificação da organização pelo operador antes do primeiro evento pago | PRD RF02 |
| S6-09 | Painel da plataforma: eventos de provedor com falha e reprocessamento; alerta de pagamento aprovado sem inscrição | API §7 |

**Aceite (M3):** itens 4, 6 e 7 do roteiro do PRD §8 passam no sandbox; reprocessar o mesmo webhook 10 vezes produz um
único conjunto de lançamentos; nenhum dado de cartão aparece em logs ou no banco.

### S7 — Operação das inscrições e reembolsos

| ID | Tarefa | Ref. |
|---|---|---|
| S7-01 | Reembolsos: solicitação, aprovação, quatro olhos acima do limite, execução no gateway, ledger, teto por item | PRD RF46; RBAC §7 |
| S7-02 | Cancelamento pelo organizador e pelo atleta conforme política do evento | PRD RF37 |
| S7-03 | Troca de divisão/categoria com cobrança ou crédito da diferença | PRD RF35 |
| S7-04 | Transferência de titularidade com novo aceite | PRD RF36 |
| S7-05 | Inscrição manual (com ou sem pagamento, link de pagamento) | PRD RF34 |
| S7-06 | Chargebacks recebidos por webhook | PRD RF47 |
| S7-07 | Ficha do participante, histórico da inscrição, leitura de dados sensíveis sob demanda com auditoria | API §5.4 |
| S7-08 | Cancelamento de evento com prévia e reembolso em massa | PRD RF16 |
| S7-09 | Comunicado operacional aos inscritos e notificação de alteração de data/local | PRD RF15 |
| S7-10 | Importação por planilha com relatório linha a linha | PRD RF40 (S) |

**Aceite:** todas as transições de estado da inscrição seguem o diagrama do PRD §5.5.1 e as proibidas retornam
`409`; reembolso parcial seguido de total nunca excede o valor pago; solicitante não aprova o próprio reembolso acima
do limite.

### S8 — Financeiro, exportações e check-in

| ID | Tarefa | Ref. |
|---|---|---|
| S8-01 | Resumo financeiro por evento e por organização, com a origem de cada número | PRD RF48; DATABASE §7 |
| S8-02 | Extrato do ledger e exportação financeira (CSV/XLSX) | PRD RF50 |
| S8-03 | Repasses registrados | PRD RF51 (S) |
| S8-04 | Check-in por QR (câmera do celular no navegador), busca por código/nome, desfazer, estatísticas | API §5.6 |
| S8-05 | Números de peito por faixa | PRD RF65 (S) |
| S8-06 | Web: dashboard do organizador (inscrições, faturamento, pendentes, confirmadas), painel financeiro, tela de credenciamento | Arquitetura §9 |
| S8-07 | Reconciliação diária: soma do ledger × pagamentos aprovados × gateway; divergência gera alerta | |

**Aceite:** o painel financeiro bate com o ledger e com o extrato do sandbox nos cenários de teste (com cupom, reembolso
parcial e chargeback); credenciamento lê 30 QR por minuto num celular intermediário e nunca mostra contato ou documento.

### S9 — Portal do atleta, privacidade e plataforma  → **M4**

| ID | Tarefa | Ref. |
|---|---|---|
| S9-01 | Login do atleta por código, sessão separada, RLS de titularidade | API §3.2; DATABASE §8.3 |
| S9-02 | Minhas inscrições, comprovante em PDF, QR, cancelamento e transferência pelo atleta, equipe pelo capitão | API §6 |
| S9-03 | Reivindicação de inscrições antigas (`claims`) | API §6 |
| S9-04 | Solicitações de titulares: fila do organizador, prazos, alertas, pacote de dados | SECURITY-LGPD §8 |
| S9-05 | Job de retenção e anonimização | SECURITY-LGPD §8.1, §9 |
| S9-06 | Painel da plataforma: verificar, suspender, reativar, taxas, modo suporte com aviso ao proprietário | RBAC §8.2 |
| S9-07 | Organização suspensa em modo somente leitura | RBAC §8.1 |
| S9-08 | Roteiro de aceite do PRD §8 automatizado em Playwright | PRD §8 |

**Aceite (M4):** o roteiro completo do PRD §8 passa em homologação; atleta A nunca vê dados de B; anonimização de um
participante preserva os números financeiros.

### S10 — Endurecimento e lançamento  → **M5**

| ID | Tarefa | Ref. |
|---|---|---|
| S10-01 | Teste de intrusão externo e correção de achados críticos e altos | SECURITY-LGPD §12.3 |
| S10-02 | DAST (ZAP) e revisão do ASVS nível 2 | |
| S10-03 | Teste de carga da abertura de inscrições (500 pedidos/min) e ajuste de limites | PRD RNF05 |
| S10-04 | Teste de restauração com medição de RTO | SECURITY-LGPD §12.5 |
| S10-05 | Alertas de segurança da SECURITY-LGPD §13.3 e plantão definido | |
| S10-06 | Auditoria de acessibilidade do fluxo público | PRD RNF10 |
| S10-07 | Documentos jurídicos finais publicados (termos, privacidade, DPA, suboperadores) | SECURITY-LGPD §15 |
| S10-08 | Runbooks: incidente, webhook parado, reprocessamento, abertura de inscrições de evento grande | |
| S10-09 | Primeiro evento pago com organizador piloto, com acompanhamento da equipe no dia | |

**Aceite (M5):** checklist da SECURITY-LGPD §15 completo; o evento piloto pago fecha sem pagamento órfão, sem
overselling e com o financeiro conciliado.

## 5. Caminho crítico e dependências

```
S0 ─► S1 ─► S2 ─► S3 ─► S4 ─► S5 ─► S6 ─► S7 ─► S8 ─► S9 ─► S10
                         │      │      ▲
                         │      │      └── depende do gateway (S4-09) e do modelo de recebimento (S5-12)
                         │      └── M2: piloto gratuito em produção
                         └── jurídico começa aqui (DPA, termos, RIPD) para estar pronto no S10
```

| Dependência externa | Precisa estar pronta | Bloqueia |
|---|---|---|
| Escolha do gateway e conta sandbox | fim do S4 | S6 inteiro |
| Modelo de recebimento (intermediação × subconta) | fim do S5 | S6-05, S8-03, contrato |
| Advogado: DPA e termos | fim do S2 (DPA), fim do S9 (demais) | S2-09, M5 |
| Advogado: RIPD de saúde, menores e portal | fim do S8 | M5 |
| Organizador piloto | início do S4 | M2 e M5 |
| Provedor de e-mail transacional com domínio verificado | fim do S4 | M2 |
| Conta de nuvem com KMS e região Brasil | início do S2 | S2-01 |
| Empresa de teste de intrusão contratada | início do S8 | S10-01 |

## 6. Riscos

| Risco | Prob. | Impacto | Mitigação |
|---|---|---|---|
| Atraso na decisão do gateway | Média | Alto | Interface `PaymentProvider` + adaptador falso desde o S6-01; decisão com data marcada no S4 |
| Motor de modalidades não cobrir um regulamento real | Média | Alto | Piloto gratuito no M2; validar modelos com 3 organizadores de esportes diferentes antes do S3 |
| Complexidade regulatória de intermediar pagamentos | Média | Alto | Preferir subcontas/split do gateway (o organizador recebe direto) se o jurídico indicar; decisão no S5 |
| RLS com Prisma causar bugs sutis de contexto | Baixa | Alto | Teste de "aplicação sem filtro" provando a RLS (RBAC §11); interceptor único de transação |
| Escopo crescer durante o MVP | Alta | Médio | Itens `S` caem primeiro; qualquer item `F` entra só com troca explícita por outro de mesmo tamanho |
| Pico na abertura de inscrições derrubar o banco | Baixa | Alto | Teste de carga no S5 e S10; fila de entrada no Redis como plano B (DATABASE §5.2) |
| Dependência de uma pessoa para pagamentos | Média | Médio | Pareamento e revisão obrigatória por outra pessoa em `payments` |

## 7. Depois do MVP

Estimativas em sprints para a mesma equipe; serão refinadas quando o MVP estiver em uso.

| Fase | Épico | Conteúdo | Estimativa |
|---|---|---|---|
| 4 — Operação | Kits e logística | Kits, tamanhos, pontos e agendamento de retirada, relatório de pendentes | 2 |
| 4 | Check-in offline | PWA com sincronização (o endpoint já aceita `checkedInAt` no passado) | 2 |
| 4 | Equipes e assessorias | Gestores de equipe, convites, inscrição coletiva, cupons e descontos por volume | 2 |
| 4 | Lista de espera | Oferta automática com prazo ao liberar vaga | 1 |
| 5 — CRM e automação | CRM | Etiquetas, segmentos, recorrência, inventário editável na interface | 2 |
| 5 | WhatsApp e automações | WhatsApp Business Platform, gatilhos configuráveis, campanhas com consentimento | 3 |
| 5 | Webhooks de saída | Contrato da API §9 | 1 |
| 6 — Inteligência esportiva | Resultados | Importação, integração com cronometragem, classificações, correções com histórico, publicação | 3 |
| 6 | Rankings e relatórios avançados | Rankings por equipe e temporada, conversão, abandono, distribuição geográfica agregada | 2 |
| 6 | Integração com o DOMINI | Eventos parceiros e resultados no app DOMINI via API pública (PRD do DOMINI §27.1) | 1 |

## 8. Como acompanhar

- Este arquivo é a fonte do plano; as caixas da §3 valem por pull request, e cada sprint fecha com o aceite marcado
  aqui (`✅ S3 — aceite verificado em AAAA-MM-DD`).
- Ao fim de cada sprint: demonstração do critério de aceite, atualização dos riscos e recalibração do prazo.
- Mudança de escopo entra por pull request neste arquivo, com o item trocado e o motivo.
