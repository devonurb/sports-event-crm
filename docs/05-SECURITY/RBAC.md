# RBAC — Papéis, Permissões e Políticas de Acesso

**Versão:** 0.1 (rascunho) · Relacionado: [PRD §5.1](../01-PRODUCT/PRD.md), [DATABASE §8](../03-DATABASE/DATABASE.md),
[`schema.prisma`](../../apps/api/prisma/schema.prisma)

## 1. Princípios

1. **Negado por padrão.** Um endpoint sem permissão declarada não sobe: o teste de cobertura (§11) falha o CI.
2. **O backend decide.** A interface só esconde botões a partir da lista de permissões que o backend devolve; nenhuma
   decisão de acesso vive apenas no frontend.
3. **Permissões são atômicas** (`recurso.ação`) e os papéis são só agrupamentos. O código verifica permissões, nunca
   nomes de papéis (`if (role === 'admin')` é proibido).
4. **Três dimensões em toda decisão**: *quem* (membership ativa), *o quê* (permissão) e *onde* (organização + evento).
   Uma quarta, *quais campos*, controla dados pessoais (§5).
5. **Sem escalada.** Ninguém concede permissão que não tem, nem edita o próprio acesso.
6. **Recurso sem acesso responde `404`**, não `403`, para não confirmar que existe (OWASP API1 — BOLA). `403` só quando
   o recurso já é visível ao usuário e a *ação* é negada (ex.: vê a inscrição mas não pode reembolsar).
7. **Ações irreversíveis ou de alto impacto exigem MFA recente** (step-up, §6) e algumas exigem segunda pessoa (§7).

## 2. Modelo

```
User ──< Membership >── Organization
            │  status: INVITED | ACTIVE | REVOKED
            │  allEvents: boolean ──< MembershipEvent >── Event   (escopo de eventos)
            │  permissionsVersion: int                              (invalidação de cache)
            └── Role ──< RolePermission >── Permission
                         (do catálogo)       key, scope, sensitivity, requiresMfa
```

- Um usuário tem **no máximo uma membership por organização** e **um papel por membership**. Precisa de mais? Cria-se
  um papel personalizado que una as permissões. Isso mantém a pergunta "o que esta pessoa pode fazer?" com uma resposta
  só.
- **[Decisão]** Cada permissão do catálogo tem um `scope`:

| `scope` | Significado | Exemplos |
|---|---|---|
| `ORGANIZATION` | Vale para a organização inteira; não faz sentido por evento | gerenciar membros, dados da organização, extrato consolidado, repasses |
| `EVENT` | Vale nos eventos alcançados pela membership | editar evento, ver inscrições, check-in, reembolsar |

- Membership **restrita a eventos** (`allEvents = false`) só pode receber papel cujas permissões sejam todas `EVENT`.
  A API recusa a combinação (`422 ROLE_NOT_EVENT_SCOPABLE`); a interface filtra os papéis oferecidos.
- Permissões de evento em membership com `allEvents = true` valem também para eventos **criados depois**.

### 2.1. Permissão efetiva

```
can(membership, permission, event?) =
     membership.status = ACTIVE
 AND organization.status ≠ SUSPENDED (exceto permissões de leitura financeira e exportação, §8)
 AND permission ∈ role.permissions
 AND (permission.scope = ORGANIZATION
      OR membership.allEvents
      OR event.id ∈ membership.events)
 AND (não permission.requiresMfa OR sessão com MFA verificado há ≤ 10 min)
```

O `event` vem **do recurso carregado do banco** (ex.: `registration.eventId`), nunca de um parâmetro da requisição
sozinho. Ver §9.

## 3. Catálogo de permissões

Sensibilidade: **B** baixa, **M** média (dados pessoais ou dinheiro), **A** alta (dado sensível, operação irreversível
ou que afeta muitos registros). `MFA` = exige step-up.

### 3.1. Organização e equipe

| Permissão | Escopo | Sens. | MFA | Descrição |
|---|---|---|---|---|
| `organization.read` | ORG | B | | Ver dados da organização |
| `organization.update` | ORG | M | | Editar dados, logotipo, endereço |
| `organization.update_payout_account` | ORG | A | ✓ | Alterar conta de recebimento de repasses |
| `members.read` | ORG | B | | Listar membros e papéis |
| `members.invite` | ORG | M | | Convidar membros |
| `members.update_role` | ORG | A | ✓ | Trocar papel ou escopo de eventos de um membro |
| `members.revoke` | ORG | M | ✓ | Revogar acesso e encerrar sessões do membro |
| `roles.manage` | ORG | A | ✓ | Criar, editar e excluir papéis personalizados |
| `audit.read` | ORG | M | | Ver trilha de auditoria |
| `settings.privacy` | ORG | A | ✓ | Políticas de retenção, documentos da organização |

### 3.2. Eventos e estrutura esportiva

| Permissão | Escopo | Sens. | MFA | Descrição |
|---|---|---|---|---|
| `events.create` | ORG | M | | Criar e duplicar eventos (o criador restrito a eventos ganha acesso ao evento criado, §4.3) |
| `events.read` | EVENT | B | | Ver configuração do evento, inclusive rascunhos |
| `events.update` | EVENT | M | | Editar dados, estrutura esportiva, campos, documentos |
| `events.publish` | EVENT | M | | Publicar, pausar e retomar inscrições |
| `events.cancel` | EVENT | A | ✓ | Cancelar evento (dispara fluxo de reembolso em massa) |
| `pricing.manage` | EVENT | M | | Lotes, preços e taxa de serviço repassada |
| `coupons.manage` | EVENT | M | | Criar, editar e desativar cupons |
| `courtesies.issue` | EVENT | M | | Emitir cortesias (até o limite do evento) |

### 3.3. Inscrições e participantes

| Permissão | Escopo | Sens. | MFA | Descrição |
|---|---|---|---|---|
| `registrations.read` | EVENT | M | | Listar e ver inscrições (campos conforme §5) |
| `registrations.create_manual` | EVENT | M | | Inscrição manual e importação por planilha |
| `registrations.change_category` | EVENT | M | | Trocar divisão/categoria, com cobrança ou crédito |
| `registrations.transfer` | EVENT | M | | Transferir titularidade |
| `registrations.cancel` | EVENT | M | | Cancelar inscrição (o reembolso é permissão separada) |
| `registrations.reclassify` | EVENT | M | | Reclassificar inscritos após nova versão de categorias |
| `participants.read_contact` | EVENT | M | | Ver e-mail e telefone |
| `participants.read_document` | EVENT | M | | Ver documento sem máscara (ação auditada) |
| `participants.read_sensitive` | EVENT | A | | Ver respostas `SENSITIVE` |
| `participants.read_health` | EVENT | A | ✓ | Ver respostas `HEALTH` e baixar documentos de saúde (auditado a cada leitura) |
| `participants.update` | EVENT | M | | Corrigir dados cadastrais do participante |
| `participants.export` | EVENT | A | ✓ | Exportar lista (colunas limitadas pelas permissões de leitura, §5) |

> Participantes pertencem à organização, mas o acesso é por **evento**: um membro restrito ao evento X só vê
> participantes que têm inscrição no evento X, e só os dados dessa inscrição. A ficha completa (todas as inscrições)
> exige membership `allEvents = true`.

### 3.4. Financeiro

| Permissão | Escopo | Sens. | MFA | Descrição |
|---|---|---|---|---|
| `finance.read_event` | EVENT | M | | Painel financeiro do evento |
| `finance.read_org` | ORG | M | | Painel consolidado, extrato do ledger, repasses |
| `finance.export` | ORG | M | ✓ | Exportar extrato |
| `orders.read` | EVENT | M | | Ver pedidos e pagamentos |
| `refunds.request` | EVENT | M | | Solicitar reembolso (entra como `REQUESTED`) |
| `refunds.approve` | EVENT | A | ✓ | Aprovar e executar reembolso |
| `payouts.manage` | ORG | A | ✓ | Registrar e conciliar repasses |

### 3.5. Operação do evento

| Permissão | Escopo | Sens. | MFA | Descrição |
|---|---|---|---|---|
| `checkin.perform` | EVENT | B | | Ler QR, buscar por código/nome, credenciar |
| `checkin.undo` | EVENT | M | | Desfazer um check-in (motivo obrigatório) |
| `bibs.manage` | EVENT | M | | Faixas e atribuição de números de peito |
| `results.manage` | EVENT | M | | Importar, corrigir e publicar resultados (Fase 6) |

### 3.6. Comunicação e atendimento

| Permissão | Escopo | Sens. | MFA | Descrição |
|---|---|---|---|---|
| `communications.send_operational` | EVENT | M | | Enviar aviso operacional aos inscritos do evento |
| `communications.send_marketing` | ORG | M | | Campanhas para quem consentiu (Fase 5) |
| `support.manage` | EVENT | M | | Chamados e solicitações dos atletas |
| `privacy_requests.manage` | ORG | A | ✓ | Atender solicitações de titulares (acesso, correção, eliminação) |

O catálogo é código (`packages/shared-types/permissions.ts`), sincronizado com a tabela `permissions` por migração.
Remover uma permissão do catálogo exige migração que a retire dos papéis personalizados e registre auditoria.

## 4. Papéis padrão

Criados para toda organização nova (`is_system = true`). Não podem ser excluídos; somente **Proprietário** não pode ser
editado. Os demais podem ser editados pelo proprietário, e "restaurar padrão" volta à definição abaixo.

### 4.1. Matriz

✓ = concedido · — = não concedido · Coluna **Escopo** indica se o papel pode ser restrito a eventos.

| Permissão | Proprietário | Administrador | Financeiro | Gerente de eventos | Atendimento | Credenciamento | Marketing |
|---|---|---|---|---|---|---|---|
| **Escopo** | org | org | org | org ou eventos | org ou eventos | org ou eventos | org |
| `organization.read` | ✓ | ✓ | ✓ | — | — | — | ✓ |
| `organization.update` | ✓ | ✓ | — | — | — | — | — |
| `organization.update_payout_account` | ✓ | — | — | — | — | — | — |
| `members.read` | ✓ | ✓ | ✓ | — | — | — | — |
| `members.invite` / `members.revoke` | ✓ | ✓ | — | — | — | — | — |
| `members.update_role` | ✓ | ✓¹ | — | — | — | — | — |
| `roles.manage` | ✓ | — | — | — | — | — | — |
| `audit.read` | ✓ | ✓ | ✓ | — | — | — | — |
| `settings.privacy` | ✓ | — | — | — | — | — | — |
| `events.create` | ✓ | ✓ | — | ✓² | — | — | — |
| `events.read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `events.update` / `events.publish` | ✓ | ✓ | — | ✓ | — | — | — |
| `events.cancel` | ✓ | — | — | — | — | — | — |
| `pricing.manage` / `coupons.manage` | ✓ | ✓ | — | ✓ | — | — | — |
| `courtesies.issue` | ✓ | ✓ | — | ✓ | — | — | — |
| `registrations.read` | ✓ | ✓ | ✓ | ✓ | ✓ | ✓³ | — |
| `registrations.create_manual` | ✓ | ✓ | — | ✓ | ✓ | — | — |
| `registrations.change_category` / `.transfer` / `.cancel` | ✓ | ✓ | — | ✓ | ✓ | — | — |
| `registrations.reclassify` | ✓ | ✓ | — | ✓ | — | — | — |
| `participants.read_contact` | ✓ | ✓ | ✓ | ✓ | ✓ | — | — |
| `participants.read_document` | ✓ | ✓ | ✓ | — | ✓ | — | — |
| `participants.read_sensitive` | ✓ | ✓ | — | ✓ | — | — | — |
| `participants.read_health` | ✓ | — | — | — | — | — | — |
| `participants.update` | ✓ | ✓ | — | ✓ | ✓ | — | — |
| `participants.export` | ✓ | ✓ | ✓ | ✓ | — | — | — |
| `finance.read_event` | ✓ | ✓ | ✓ | ✓ | — | — | — |
| `finance.read_org` / `finance.export` | ✓ | ✓ | ✓ | — | — | — | — |
| `orders.read` | ✓ | ✓ | ✓ | ✓ | ✓ | — | — |
| `refunds.request` | ✓ | ✓ | ✓ | ✓ | ✓ | — | — |
| `refunds.approve` | ✓ | ✓ | ✓ | — | — | — | — |
| `payouts.manage` | ✓ | — | ✓ | — | — | — | — |
| `checkin.perform` | ✓ | ✓ | — | ✓ | ✓ | ✓ | — |
| `checkin.undo` | ✓ | ✓ | — | ✓ | — | — | — |
| `bibs.manage` | ✓ | ✓ | — | ✓ | — | — | — |
| `results.manage` | ✓ | ✓ | — | ✓ | — | — | — |
| `communications.send_operational` | ✓ | ✓ | — | ✓ | ✓ | — | ✓ |
| `communications.send_marketing` | ✓ | ✓ | — | — | — | — | ✓ |
| `support.manage` | ✓ | ✓ | — | ✓ | ✓ | — | — |
| `privacy_requests.manage` | ✓ | ✓ | — | — | — | — | — |

¹ Administrador não pode atribuir nem remover o papel Proprietário, nem alterar papéis com permissões que ele não
tem (§4.2).
² `events.create` é `ORGANIZATION`; no papel Gerente de eventos restrito a eventos ela é **removida** da permissão
efetiva (o papel continua válido). Ver §4.3.
³ Credenciamento vê inscrições somente na projeção `checkin` (§5): nome, divisão, categoria, número de peito, tamanho
de camisa e situação. Sem contato, documento ou respostas.

**[Decisão]** Dado de saúde (`participants.read_health`) fica só com o Proprietário por padrão; a organização concede
explicitamente a quem precisa (ex.: um papel "Equipe médica"). O documento de arquitetura não definia isso; é a
aplicação do princípio de necessidade da LGPD.

### 4.2. Regras invioláveis

Verificadas no serviço, testadas e não configuráveis:

| # | Regra |
|---|---|
| R1 | Toda organização tem **pelo menos um** Proprietário ativo. Remover/rebaixar o último é recusado. |
| R2 | Só um Proprietário atribui ou remove o papel Proprietário (transferência: PRD RF10, com MFA de quem transfere). |
| R3 | **Sem escalada**: ao convidar, trocar papel ou editar papel personalizado, o conjunto de permissões resultante deve estar contido nas permissões efetivas de quem faz a ação. |
| R4 | Ninguém altera o próprio papel, escopo de eventos ou status. |
| R5 | Editar um papel personalizado em uso exige `roles.manage`; R3 é verificada contra quem edita. A mudança vale para todos os membros do papel, incrementa o `permissions_version` de cada um e é auditada com a lista de membros afetados. Se a edição incluir permissão de sensibilidade **A**, membros do papel sem MFA ficam sem essa permissão até ativá-lo (§6). |
| R6 | Convite só pode ser aceito pelo usuário cujo e-mail verificado é igual a `invited_email`. |
| R7 | Revogar membership corta o acesso àquela organização na requisição seguinte: a membership ativa é conferida no banco a cada requisição e a versão de permissões muda (§9.3, ADR-0022). As sessões são da pessoa, não da organização, e continuam valendo para as outras organizações dela. |
| R8 | Papel com permissões `ORGANIZATION` não pode ser atribuído a membership restrita a eventos, exceto as permissões que o próprio papel padrão declara como removíveis (nota ²). |

### 4.3. Criador de evento com escopo restrito

Um Gerente de eventos com `allEvents = true` cria eventos livremente. Se a organização quiser que um gerente restrito
crie eventos, concede-se a ele um papel personalizado com `events.create`; para isso a membership precisa ser
`allEvents = true` (R8). **[Decisão]** Não há "acesso automático ao evento que criou" para memberships restritas: isso
criaria um caminho de autoconcessão de escopo, contrário a R4.

## 5. Acesso a propriedades (dados pessoais)

O mesmo endpoint devolve campos diferentes conforme as permissões (OWASP API3 — exposição excessiva de propriedades).
A resposta é montada a partir de **projeções** declaradas; nunca a partir da entidade inteira com campos removidos.

| Projeção | Campos | Exige |
|---|---|---|
| `checkin` | nome (social, se houver), divisão, categoria, nº de peito, tamanho de camisa, status, situação do check-in | `checkin.perform` ou `registrations.read` |
| `basic` | `checkin` + código, data da inscrição, equipe, origem, idade (não a data de nascimento) | `registrations.read` |
| `contact` | e-mail, telefone | `participants.read_contact` |
| `document` | documento completo; sem a permissão, aparece mascarado `***.456.789-**` | `participants.read_document` |
| `personal` | data de nascimento, sexo esportivo, endereço, respostas `COMMON` | `registrations.read` + `participants.read_contact` |
| `sensitive` | respostas `SENSITIVE` | `participants.read_sensitive` |
| `health` | respostas `HEALTH`, links de documentos de saúde | `participants.read_health` + MFA |
| `financial` | valores do pedido, pagamentos, reembolsos | `orders.read` |

Regras:

- Uma lista nunca devolve `health` nem `sensitive`: esses campos só aparecem na ficha individual, um participante por
  vez, e cada leitura gera `audit_logs.action = 'READ_SENSITIVE'`.
- **Busca por CPF** só aceita o documento completo e devolve no máximo uma pessoa; não há busca parcial por documento
  (evita enumeração).
- **Exportação**: o usuário escolhe colunas; o servidor oferece apenas colunas das projeções que ele possui. `health`
  nunca é exportável no MVP. O arquivo expira em 24 h, é baixado por URL assinada e a auditoria registra filtros,
  colunas e número de linhas.
- **Escrita** também é por propriedade: DTOs de atualização por permissão (`participants.update` não altera
  `athlete_account_id`, `document_hash` ou `anonymized_at`). Campos não declarados no DTO são rejeitados
  (`whitelist` + `forbidNonWhitelisted`), não ignorados.

## 6. MFA e step-up

- MFA (TOTP) **obrigatório** para quem tiver qualquer permissão de sensibilidade **A** — a regra é por permissão, não
  por nome de papel, para cobrir papéis personalizados. Sem MFA configurado, essas permissões ficam inativas e a
  interface leva o usuário à configuração.
- Permissões marcadas `MFA` exigem verificação nos últimos **10 minutos** (`sessions.mfa_verified_at`). Fora da janela,
  a API responde `401 STEP_UP_REQUIRED` e a interface pede o código e repete a ação.
- Códigos de recuperação: 10, uso único, armazenados com hash.

## 7. Segregação de funções (quatro olhos)

| Ação | Regra | Prioridade |
|---|---|---|
| Reembolso acima de um limite por item configurado pela organização (padrão: desligado) | Quem solicita não aprova. `refunds.requested_by_id ≠ approved_by_id`. | S |
| Reembolso em massa (cancelamento de evento) | Prévia gerada por quem tem `events.cancel`; execução confirmada por segunda pessoa com `refunds.approve`, se a organização tiver mais de um membro com essa permissão. | M |
| Alteração da conta de repasse | Notifica todos os proprietários por e-mail; repasses ficam retidos por 48 h após a troca. | M |
| Cortesias acima do limite do evento | Recusadas; o limite só é alterado com `pricing.manage`. | M |

Reembolsos automáticos (pagamento aprovado sem vaga, duplicado) são feitos pelo sistema com ator `SYSTEM` e não passam
por aprovação.

## 8. Situações especiais

### 8.1. Organização suspensa

Somente leitura para o que a organização precisa para cumprir obrigações: `finance.read_*`, `finance.export`,
`orders.read`, `registrations.read`, `participants.export` (para atender atletas) e `refunds.approve`. Todo o resto é
negado com `423 ORGANIZATION_SUSPENDED`. Páginas públicas dos eventos ficam fora do ar.

### 8.2. Superadmin

- Superadmin **não é membro** das organizações e não tem permissão de tenant por padrão.
- Painel da plataforma usa permissões próprias (`platform.organizations.verify`, `platform.organizations.suspend`,
  `platform.fees.manage`, `platform.integrations.read`, `platform.support_session.start`), concedidas por usuário,
  com MFA obrigatório.
- **Modo suporte** (PRD RF76): abre `support_sessions` com justificativa e validade de até 60 min. Durante a sessão o
  superadmin age com as permissões do papel **Administrador** daquela organização, **sem** `participants.read_health`
  e sem permissões de escrita financeira. Toda ação é auditada com `actor_type = SUPERADMIN_SUPPORT`, e o proprietário
  vê as sessões na auditoria e recebe e-mail no início de cada uma.

### 8.3. Atleta e responsável

O portal do atleta **não usa RBAC**. O acesso é por titularidade, verificado no backend e reforçado pela RLS
(DATABASE §8.3):

| O atleta pode | Condição |
|---|---|
| Ver inscrição, pedido, comprovante, QR | É titular (`registration_holders` → `participants.athlete_account_id`) ou comprador do pedido |
| Ver/inscrever menor | Existe `guardianships` com ele como responsável, na mesma organização |
| Cancelar, transferir, trocar categoria | É titular ou responsável **e** a política do evento permite naquela data |
| Gerenciar equipe | É capitão (`holder.role = CAPTAIN`) |
| Exercer direitos LGPD | Sobre os próprios dados e os dos menores sob sua responsabilidade |

O link de acompanhamento do pedido sem login (`orders.public_token`) dá acesso somente-leitura ao pedido e às
inscrições dele, na projeção `checkin` + `financial` do próprio pedido.

### 8.4. Dispositivos de credenciamento

No MVP, cada operador faz login com sua própria conta (papel Credenciamento, restrito ao evento). Não há conta
compartilhada de dispositivo: a auditoria precisa dizer **quem** credenciou. Sessões desse papel expiram em 18 h.

## 9. Implementação no NestJS

### 9.1. Resolução do contexto

```
Requisição → SessionGuard (cookie → user, sessão válida)
           → TenantGuard  (rota /orgs/:orgSlug/... → membership ACTIVE do user nessa org; senão 404)
           → set_config('app.organization_id') na transação (DATABASE §8.1)
           → PermissionGuard (permissão declarada no handler)
           → Handler carrega o recurso pelo repositório com escopo de tenant
           → EventScopePolicy (usa resource.eventId)
           → Serializer por projeções
```

A organização ativa vem da **rota**, não de cabeçalho livre nem do corpo. O frontend não envia `organization_id` em
payload; se enviar, o DTO rejeita.

### 9.2. Declaração nos handlers

```ts
@Post(':registrationId/refunds')
@RequirePermission('refunds.request', { event: 'fromResource' })
async requestRefund(
  @Resource(RegistrationLoader, 'registrationId') registration: Registration, // carrega com tenant; 404 se não existir
  @Body() dto: RequestRefundDto,
  @Actor() actor: ActorContext,
) { … }
```

- `RequirePermission` é obrigatório em todo handler autenticado (lint + teste de cobertura). Handlers públicos usam
  `@Public()` explícito.
- `event: 'fromResource'` faz o `EventScopePolicy` usar `registration.eventId` depois do carregamento.
  `event: 'fromParam'` só é aceito em rotas cujo próprio recurso é o evento (`/events/:eventId`), e ainda assim o
  evento é carregado com escopo de tenant antes da checagem.
- Listagens com escopo de evento: o repositório recebe `actor.eventScope` (`ALL` ou lista de IDs) e o aplica no
  `WHERE`. Uma listagem da organização (ex.: `/participants`) para membership restrita devolve apenas o que os eventos
  dela alcançam.

### 9.3. Cache de permissões

- Permissões efetivas por membership ficam no Redis: `perm:{membershipId}:{permissionsVersion}` → conjunto de chaves +
  escopo de eventos, TTL 10 min.
- Qualquer mudança em papel, permissões do papel, escopo ou status incrementa `memberships.permissions_version` (para
  os membros afetados) na mesma transação. A próxima requisição usa a versão nova; não há janela de permissões antigas
  além da requisição em andamento.
- Falha do Redis → lê do banco (nunca concede por falta de cache).

### 9.4. Exposição para o frontend

`GET /api/v1/orgs/:orgSlug/me` devolve `{ role, permissions[], eventScope, mfa: { enabled, verifiedAt } }`. O
frontend usa um hook `useCan('refunds.approve', eventId)` só para exibição.

## 10. Auditoria de acesso

Registram `audit_logs` (além do que o PRD RF71 já lista):

| Ação | Dados |
|---|---|
| `members.invite`, `members.update_role`, `members.revoke` | membro, papel antes/depois, escopo antes/depois |
| `roles.create/update/delete` | permissões antes/depois, membros afetados |
| `READ_SENSITIVE` | participante, projeção (`sensitive`/`health`/`document`), evento |
| `participants.export`, `finance.export` | filtros, colunas, linhas, expiração do arquivo |
| `authz.denied` | permissão, recurso, motivo (amostrado: 1 a cada 10 por usuário/minuto, para detectar varredura sem inundar o log) |
| `support_session.start/end` | superadmin, justificativa, duração |

Picos de `authz.denied` (ex.: > 50 negativas de BOLA por usuário em 5 min) geram alerta e bloqueio temporário da sessão.

## 11. Testes

| Teste | Como |
|---|---|
| **Cobertura** | Varre os metadados de todas as rotas; falha se alguma rota autenticada não tiver `@RequirePermission` ou `@Public`. |
| **Matriz** | Gerado a partir da tabela §4.1 (fonte única em `packages/shared-types/default-roles.ts`): para cada rota × papel padrão, espera `2xx` ou `403/404`. |
| **Escopo de evento** | Membro restrito ao evento A tenta ler, alterar, exportar e credenciar no evento B por ID direto → `404`. Listagens não contêm itens de B. |
| **Entre organizações** | Todo endpoint com ID de recurso é chamado com ID de outra organização → `404`, e o mesmo com a RLS isolada (aplicação sem filtro, para provar a segunda barreira). |
| **Projeções** | Snapshot das respostas por papel; Credenciamento nunca recebe `email`, `phone`, documento ou respostas. |
| **Escalada** | Administrador tenta criar papel com `roles.manage`, atribuir Proprietário, alterar o próprio papel, convidar com papel acima do seu → recusado. |
| **R1** | Remover o último proprietário → recusado. |
| **Step-up** | Ação `MFA` com verificação de 11 min atrás → `401 STEP_UP_REQUIRED`. |
| **Invalidação** | Revogar membro e, na requisição seguinte da sessão dele, receber `404`. |
| **Suspensão** | Organização suspensa: escrita → `423`; exportação financeira → permitida. |
| **Atleta** | Atleta A acessa inscrição de B por ID e pelo código → `404`; responsável vê o menor vinculado e não vê outro menor. |

## 12. Impacto no schema

Incluído em `schema.prisma` nesta versão:

- `permissions`: `scope` (`ORGANIZATION`/`EVENT`), `sensitivity` (`LOW`/`MEDIUM`/`HIGH`), `requires_mfa`.
- `memberships.permissions_version`.
- `sessions.mfa_verified_at` (substitui o booleano `mfa_verified`) e `users.mfa_recovery_codes`.
- `platform_permissions` e `user_platform_permissions` para o superadmin (§8.2); `users.is_superadmin` deixa de existir.
- `organizations.refund_dual_approval_above_cents` (§7).
