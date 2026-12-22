# PRD — Sports Event CRM

**Versão:** 0.1 (rascunho) · **Data:** dezembro de 2026 · **Status:** em revisão

| Versão | Alteração |
|---|---|
| 0.1 | Primeira versão, derivada do documento de arquitetura e visão de produto v1.0. Define o escopo do MVP, os requisitos numerados e os critérios de aceite. |

---

## 1. Visão

Uma plataforma onde o organizador **opera o negócio de eventos esportivos**, e não apenas recebe inscrições: cria o
evento, configura a estrutura esportiva, vende com controle de vagas, recebe com transparência, conhece seus atletas
e executa o dia do evento.

### 1.1. Problema

- Formulários genéricos não entendem a estrutura esportiva (prova, categoria, faixa, peso, equipe).
- Vendas acima da capacidade e pagamentos "aprovados" que não viram inscrição geram prejuízo e desgaste.
- O organizador não sabe com clareza quanto vendeu, quanto pagou de taxa, quanto recebeu e quando recebe.
- O histórico dos atletas fica espalhado em planilhas, sem segmentação nem controle de acesso.

### 1.2. Proposta de valor

Operação **centralizada, automatizada, confiável e orientada por dados**. Confiabilidade transacional (vagas,
pagamentos) e segurança (isolamento entre organizadores, LGPD) são funcionalidades do produto, não requisitos técnicos
escondidos.

### 1.3. Fora de escopo deste PRD

Cronometragem própria (o sistema importa resultados), emissão de nota fiscal, marketplace público de eventos,
aplicativo nativo. Podem entrar em versões futuras.

---

## 2. Personas

| Persona | Quem é | O que precisa |
|---|---|---|
| **Organizador (proprietário)** | Dono de uma produtora ou assessoria que realiza de 2 a 30 eventos/ano | Publicar rápido, vender sem erro, ver o dinheiro com clareza |
| **Gestor de evento** | Membro da equipe responsável por um ou mais eventos | Configurar provas, lotes e cupons; acompanhar inscrições |
| **Financeiro** | Contador ou sócio | Conciliação, taxas, reembolsos, exportações |
| **Atendimento** | Equipe que responde atletas | Encontrar a inscrição, trocar categoria, transferir, cancelar |
| **Credenciamento** | Voluntário ou staff no dia do evento | Check-in rápido pelo celular, sem ver dados que não precisa |
| **Atleta** | Participante adulto | Inscrever-se em poucos minutos, pagar por Pix, achar o comprovante |
| **Responsável legal** | Pai, mãe ou tutor | Inscrever menores e autorizar com segurança |
| **Gestor de equipe** | Técnico de assessoria ou clube | Inscrever vários atletas ou um time de uma vez |
| **Operador da plataforma** | Equipe do SaaS (superadmin) | Verificar organizadores, monitorar integrações, cobrar planos |

---

## 3. Glossário

Os termos abaixo são normativos: código, API e interface usam estes nomes.

| Termo | Significado |
|---|---|
| **Organização** | Tenant. Todo dado operacional pertence a exatamente uma organização. |
| **Evento** | Uma edição concreta (ex.: "Corrida da Cidade 2027"). |
| **Modalidade** (`sport`) | Esporte do catálogo da plataforma (corrida de rua, jiu-jitsu...). |
| **Divisão** (`division`) | O que o atleta compra: uma prova, distância, chave ou torneio dentro do evento (ex.: "10 km", "Adulto Faixa Azul", "Futsal Sub-17"). Tem preço, capacidade e tipo de inscrição (individual ou equipe). |
| **Categoria** (`category`) | Subdivisão da divisão. Pode ser **de inscrição** (o atleta escolhe e ela consome vaga, ex.: peso no jiu-jitsu) ou **de classificação** (calculada pelo sistema para resultados, ex.: faixa etária na corrida). Ver [SPORTS-ENGINE](../02-ARCHITECTURE/SPORTS-ENGINE.md). |
| **Lote** (`batch`) | Janela de preço por período e/ou quantidade. |
| **Pedido** (`order`) | Transação comercial; pode conter várias inscrições. |
| **Inscrição** (`registration`) | Direito de participar de uma divisão; pode ter um ou vários participantes (equipe). |
| **Participante** (`participant`) | Cadastro de uma pessoa **dentro de uma organização**. |
| **Conta de atleta** (`athlete account`) | Login global da pessoa no portal do atleta. Não dá a uma organização acesso aos dados que a pessoa forneceu a outra. |
| **Reserva** | Vaga bloqueada temporariamente enquanto o pagamento não é aprovado. |

---

## 4. Escopo do MVP

O MVP é a primeira versão que um organizador real pode usar para vender um evento inteiro sem planilha paralela.
Corresponde às Fases 1, 2 e 3 do roadmap e à lista "indispensável no primeiro lançamento".

| Incluído no MVP | Fica para depois |
|---|---|
| Organizações, equipe, papéis e permissões | Funções personalizadas avançadas por evento (v1.1) |
| Eventos, divisões, categorias configuráveis, campos personalizados | Importação de resultados e rankings (Fase 6) |
| Lotes, cupons, cortesias | Campanhas promocionais e descontos por volume (Fase 5) |
| Página pública e fluxo de inscrição individual, de menor e de equipe | Inscrição em grupo por planilha do gestor de equipe (v1.1) |
| Pedido, Pix e cartão, webhooks, confirmação automática | Boleto, split automático de repasse (v1.1) |
| Cancelamento, reembolso total e parcial, transferência, troca de categoria | Lista de espera com oferta automática (v1.1) |
| Lista de participantes, filtros, exportação CSV/XLSX auditada | Segmentação e etiquetas do CRM (Fase 5) |
| Painel financeiro: vendido, recebido, taxas, disponível | Conciliação automática com extrato (v1.1) |
| E-mails transacionais | WhatsApp e automações configuráveis (Fase 5) |
| Check-in por QR Code (online) | Check-in offline e kits completos (Fase 4) |
| Aceite versionado de documentos, consentimentos, solicitações do titular | Inventário de tratamentos editável na interface (v1.1) |
| Auditoria das operações sensíveis | — |
| Portal do atleta mínimo: minhas inscrições e comprovantes | Histórico esportivo e resultados no portal |

---

## 5. Requisitos funcionais

Prioridade: **M** = MVP obrigatório, **S** = MVP desejável (pode cair se atrasar), **F** = futuro.

### 5.1. Organizações, usuários e acesso

| ID | Requisito | Prior. |
|---|---|---|
| RF01 | Cadastrar organização (PF ou PJ) com documento (CPF/CNPJ validado por dígito verificador), nome fantasia, contato, endereço e logotipo. | M |
| RF02 | Verificação da organização pelo operador da plataforma antes de publicar o primeiro evento **pago**. Eventos gratuitos podem ser publicados sem verificação. | M |
| RF03 | Convidar membros por e-mail com um papel; o convite expira em 7 dias e só pode ser aceito pelo e-mail convidado. | M |
| RF04 | Papéis padrão: Proprietário, Administrador, Financeiro, Gerente de eventos, Atendimento, Credenciamento, Marketing. | M |
| RF05 | Restringir um membro a eventos específicos (ex.: credenciamento só do evento X). | M |
| RF06 | Proprietário cria papéis personalizados a partir do catálogo de permissões. | S |
| RF07 | Um usuário pode pertencer a várias organizações e alternar entre elas (OrganizationSwitcher). | M |
| RF08 | Login por e-mail e senha, verificação de e-mail, recuperação de senha, sessões revogáveis, histórico de acessos. | M |
| RF09 | MFA (TOTP) obrigatório para quem tiver qualquer permissão de alta sensibilidade (na prática Proprietário, Administrador e Financeiro), com step-up para ações críticas; opcional para os demais. Ver [RBAC §6](../05-SECURITY/RBAC.md). | M |
| RF10 | Transferência de propriedade da organização, com confirmação por MFA do proprietário atual. | S |

### 5.2. Eventos

| ID | Requisito | Prior. |
|---|---|---|
| RF11 | Criar evento com nome, slug único na plataforma, descrição, banner, modalidade principal, data/hora com fuso, local, regulamento, janela de inscrições e capacidade total opcional. | M |
| RF12 | Ciclo de vida do evento: `DRAFT → PUBLISHED → IN_PROGRESS → COMPLETED → ARCHIVED`, mais `CANCELLED` a partir de qualquer estado anterior a `COMPLETED`. A abertura das inscrições **não** é um estado do evento: é calculada a partir da janela, das vagas e de uma chave manual de pausa (ver §5.2.1). | M |
| RF13 | Duplicar um evento (nova edição) copiando estrutura esportiva, campos, lotes (com datas deslocadas) e documentos, sem copiar inscrições. | M |
| RF14 | Publicar exige: ao menos uma divisão com preço ou gratuidade definida, regulamento anexado, termo de responsabilidade e política de privacidade vigentes. | M |
| RF15 | Alterar data, local ou horário de evento publicado gera notificação a todos os inscritos confirmados e registro de auditoria. | M |
| RF16 | Cancelar evento com inscrições pagas abre um fluxo de reembolso em massa, com prévia de valores e confirmação por MFA. | M |

#### 5.2.1. Situação das inscrições (calculada)

| Situação | Condição |
|---|---|
| `NOT_OPEN` | Antes de `registration_opens_at` |
| `OPEN` | Dentro da janela, evento `PUBLISHED`, sem pausa, com vaga em alguma divisão |
| `SOLD_OUT` | Dentro da janela, sem vaga em nenhuma divisão |
| `PAUSED` | Pausa manual ligada |
| `CLOSED` | Depois de `registration_closes_at` ou evento fora de `PUBLISHED` |

### 5.3. Estrutura esportiva

Detalhada em [SPORTS-ENGINE.md](../02-ARCHITECTURE/SPORTS-ENGINE.md).

| ID | Requisito | Prior. |
|---|---|---|
| RF17 | Configurar divisões do evento, cada uma com tipo de inscrição (individual/equipe), capacidade, preço por lote e regras de elegibilidade. | M |
| RF18 | Configurar categorias de inscrição (escolhidas, consomem vaga) e de classificação (calculadas). | M |
| RF19 | Regras de elegibilidade declarativas por idade (com data de referência configurável), sexo esportivo, faixa/graduação, peso, campos personalizados. | M |
| RF20 | Modelos de estrutura por modalidade (ex.: "Corrida 5/10/21 km com faixas etárias de 5 em 5 anos") que o organizador aplica e edita. Os modelos são pontos de partida, nunca regras impostas. | M |
| RF21 | Campos personalizados do formulário por evento ou divisão, com tipo, obrigatoriedade, finalidade e classe de dado (comum, sensível, saúde). | M |
| RF22 | Prévia de elegibilidade: o organizador informa um perfil de teste e vê em quais divisões/categorias ele se encaixa e por quê. | S |
| RF23 | Alterar regras de uma categoria com inscrições existentes cria uma nova versão; inscrições anteriores mantêm a versão aplicada. | M |

### 5.4. Lotes, preços e cupons

| ID | Requisito | Prior. |
|---|---|---|
| RF24 | Lotes por período, por quantidade ou ambos, por divisão. Lote vigente = primeiro lote ativo, dentro do período e com saldo, pela ordem configurada. | M |
| RF25 | Preço sempre calculado no servidor no momento do pedido; o valor enviado pelo frontend é ignorado. | M |
| RF26 | Cupons percentuais ou de valor fixo, com limite total, limite por CPF, validade, divisões aplicáveis e valor mínimo. | M |
| RF27 | Cortesias: inscrição de valor zero emitida pelo organizador, com motivo obrigatório e limite por evento. | M |
| RF28 | Toda alteração de preço, lote ou cupom gera registro de auditoria com valores antes/depois. | M |

### 5.5. Inscrições

| ID | Requisito | Prior. |
|---|---|---|
| RF29 | Fluxo público: escolher divisão → informar participante(s) → ver apenas categorias elegíveis e com vaga → responder campos → aceitar documentos → revisar → pagar. | M |
| RF30 | Ao criar o pedido, reservar as vagas por uma janela configurável por evento (padrão 15 min para cartão, 30 min para Pix). | M |
| RF31 | Inscrição de menor exige responsável legal maior de idade identificado, vínculo declarado e autorização registrada (ver §7). | M |
| RF32 | Inscrição de equipe: nome da equipe, capitão, N membros entre mínimo e máximo; regras por membro e regras da equipe (ex.: revezamento misto). Membros podem ser completados depois do pagamento até um prazo configurável. | M |
| RF33 | Um pedido pode conter várias inscrições (ex.: pai inscreve a família). | M |
| RF34 | Inscrição manual pelo organizador, com ou sem pagamento, marcada como origem `MANUAL`. | M |
| RF35 | Troca de categoria/divisão pelo atendimento ou pelo atleta (se o evento permitir), com cobrança ou crédito da diferença. | M |
| RF36 | Transferência de titularidade até prazo configurável, com taxa opcional; o novo titular aceita os documentos novamente. | M |
| RF37 | Cancelamento pelo atleta segundo a política do evento (prazo e percentual de reembolso), ou pelo organizador a qualquer tempo. | M |
| RF38 | Código público de inscrição legível (ex.: `CDC27-004821`), distinto do UUID interno, sem sequência global adivinhável entre eventos. | M |
| RF39 | Impedir inscrição duplicada do mesmo participante na mesma divisão (configurável: alguns eventos aceitam, ex.: absoluto + categoria no jiu-jitsu são divisões distintas). | M |
| RF40 | Importar inscrições por planilha com validação linha a linha e relatório de erros antes de efetivar. | S |
| RF41 | Lista de espera por divisão; ao liberar vaga, o primeiro da fila recebe um link com prazo. | F |

#### 5.5.1. Estados da inscrição

| Estado | Significado | Consome vaga |
|---|---|---|
| `PENDING` | Criada dentro de um pedido não pago, com reserva válida | Sim (reservada) |
| `CONFIRMED` | Pagamento aprovado, gratuita ou cortesia | Sim (vendida) |
| `EXPIRED` | Reserva venceu sem pagamento | Não |
| `WAITLISTED` | Na lista de espera (futuro) | Não |
| `CANCELLED` | Cancelada sem reembolso pendente | Não |
| `REFUND_PENDING` | Reembolso solicitado ao gateway | Não |
| `REFUNDED` | Reembolsada | Não |
| `TRANSFERRED` | Titularidade passada; a inscrição nova nasce `CONFIRMED` | Não (a nova consome) |

**[Decisão]** O documento de arquitetura listava `PENDING` e `RESERVED` separados. Unificamos em `PENDING` com reserva,
porque não existe inscrição pendente sem reserva válida: quando a reserva vence, a inscrição vira `EXPIRED`.

Transições permitidas:

```
PENDING ──pagamento aprovado──▶ CONFIRMED ──transferência──▶ TRANSFERRED
   │                               │  └──cancelamento com reembolso──▶ REFUND_PENDING ──▶ REFUNDED
   │                               └──cancelamento sem reembolso──▶ CANCELLED
   └──reserva vencida──▶ EXPIRED
   └──cancelamento──▶ CANCELLED
```

Nenhuma outra transição é aceita pelo backend. Toda transição grava `registration_status_history`.

### 5.6. Pagamentos e financeiro

| ID | Requisito | Prior. |
|---|---|---|
| RF42 | Pagamento por Pix e cartão de crédito via gateway com tokenização; a plataforma nunca armazena PAN/CVV. | M |
| RF43 | Confirmação **somente** por webhook validado (assinatura + consulta ao gateway quando o provedor não assina). Retorno do navegador apenas mostra "processando". | M |
| RF44 | Webhooks idempotentes, tolerantes a duplicidade e a ordem trocada (ver DATABASE §6). | M |
| RF45 | Pagamento aprovado após a reserva vencer: tentar re-reservar; se não houver vaga, reembolsar automaticamente e notificar o atleta e o organizador. | M |
| RF46 | Reembolso total e parcial, com motivo, solicitante e aprovação segundo permissão. | M |
| RF47 | Registrar chargebacks recebidos por webhook, com status e impacto no saldo. | M |
| RF48 | Painel financeiro por evento e por organização com: **vendido** (bruto confirmado), **descontos**, **taxa da plataforma**, **taxa do gateway**, **reembolsos**, **chargebacks**, **recebido líquido**, **a receber** (com data prevista) e **disponível para repasse**. | M |
| RF49 | Saldos (a receber, recebido, disponível, repassado) derivam do ledger imutável e valores comerciais (vendido, descontos, taxas) dos itens de pedido e pagamentos imutáveis; nenhum número do painel é um campo editável. | M |
| RF50 | Exportar extrato financeiro em CSV/XLSX. | M |
| RF51 | Repasses registrados com data, valor, conta de destino e comprovante. | S |

### 5.7. Participantes (CRM básico)

| ID | Requisito | Prior. |
|---|---|---|
| RF52 | Cadastro único do participante por organização, deduplicado por CPF (ou documento estrangeiro + data de nascimento). | M |
| RF53 | Ficha do participante: dados, inscrições, pagamentos, aceites, consentimentos, histórico de atendimento. | M |
| RF54 | Campos de classe "saúde" e "sensível" visíveis apenas a quem tem a permissão específica; mascarados nas listagens e excluídos das exportações por padrão. | M |
| RF55 | Busca por nome, e-mail, CPF (exato) e código de inscrição. | M |
| RF56 | Exportação de participantes exige permissão, registra quem exportou, quais colunas e filtros, e gera arquivo com expiração. | M |
| RF57 | Etiquetas, segmentos e indicadores de recorrência. | F |

### 5.8. Comunicação

| ID | Requisito | Prior. |
|---|---|---|
| RF58 | E-mails transacionais: pedido criado (com instruções Pix), inscrição confirmada (com QR), lembrete de pagamento, reembolso, alteração do evento, transferência. | M |
| RF59 | Envio assíncrono por fila com reprocessamento e registro de entrega. | M |
| RF60 | Mensagens operacionais e de marketing separadas; marketing só para quem consentiu, com descadastro em um clique. | M |
| RF61 | WhatsApp Business e automações configuráveis. | F |

### 5.9. Operação do evento

| ID | Requisito | Prior. |
|---|---|---|
| RF62 | QR Code por inscrição com identificador opaco aleatório (não contém dados pessoais). | M |
| RF63 | Check-in pela câmera do celular, com resultado imediato (ok, já credenciado, inscrição não confirmada, evento errado). | M |
| RF64 | Busca manual no credenciamento por código ou nome, exibindo só nome, divisão, categoria e tamanho de camisa. | M |
| RF65 | Atribuição de número de peito por faixa numérica por divisão, automática ou manual. | S |
| RF66 | Kits, retirada agendada, check-in offline. | F |

### 5.10. Documentos, privacidade e auditoria

| ID | Requisito | Prior. |
|---|---|---|
| RF67 | Documentos versionados (regulamento, termo de responsabilidade, autorização de menor, política de privacidade). Publicar nova versão não altera aceites antigos. | M |
| RF68 | Aceite registra: versão do documento (hash do conteúdo), quem aceitou, em nome de quem, data/hora, IP e user-agent. | M |
| RF69 | Uploads de documentos do participante (ex.: atestado) em storage privado, com URL assinada de até 5 minutos, permissão específica e prazo de retenção. | M |
| RF70 | Canal de solicitações do titular (acesso, correção, eliminação, portabilidade) com prazo e status. | M |
| RF71 | Auditoria de: login, troca de permissões, alterações de evento/preço/cupom, mudanças de status de inscrição, reembolsos, exportações, visualização de dados de saúde, downloads de documentos. | M |

### 5.11. Portal do atleta

| ID | Requisito | Prior. |
|---|---|---|
| RF72 | Conta global do atleta (e-mail + código de acesso por e-mail no MVP) que lista as inscrições feitas com aquele e-mail ou CPF verificado em qualquer organização. | M |
| RF73 | O portal mostra ao atleta apenas os seus dados; uma organização nunca enxerga inscrições do atleta em outra organização. | M |
| RF74 | Atleta baixa comprovante, QR Code e pede cancelamento/transferência dentro das regras do evento. | M |

### 5.12. Administração da plataforma

| ID | Requisito | Prior. |
|---|---|---|
| RF75 | Superadmin verifica, suspende e reativa organizações, com motivo auditado. | M |
| RF76 | Acesso do superadmin aos dados de uma organização apenas em modo de suporte explícito, com justificativa, tempo limitado e auditoria visível para o proprietário. | M |
| RF77 | Configuração das taxas da plataforma por plano e por organização. | M |
| RF78 | Monitor de integrações: webhooks com falha, fila de e-mails, pagamentos órfãos. | S |

---

## 6. Requisitos não funcionais

| ID | Requisito | Meta |
|---|---|---|
| RNF01 | Isolamento multi-tenant | Escopo por `organization_id` resolvido do servidor + RLS no PostgreSQL. Teste automatizado de acesso cruzado em **todo** endpoint autenticado. |
| RNF02 | Concorrência de vagas | Zero overselling. Teste de carga: 2.000 tentativas simultâneas por 100 vagas resultam em exatamente 100 reservas. |
| RNF03 | Disponibilidade | 99,9% mensal (meta, não SLA contratual no MVP). |
| RNF04 | Latência | P95 leitura < 500 ms, escrita < 800 ms; página pública do evento < 200 ms servida de cache. |
| RNF05 | Pico de abertura | Suportar 500 pedidos/minuto sustentados por evento na abertura de inscrições. |
| RNF06 | Durabilidade | RPO ≤ 15 min, RTO ≤ 4 h, PITR do PostgreSQL, teste de restauração trimestral. |
| RNF07 | Segurança | OWASP ASVS 5.0 nível 2 como base; senhas Argon2id; rate limiting em login, inscrição e check-in. |
| RNF08 | Privacidade | Dados mínimos por evento; dados de saúde com acesso restrito e auditado; retenção definida por classe de dado. |
| RNF09 | Rastreabilidade | Correlation ID em toda requisição, job e webhook; logs estruturados sem dados pessoais em texto claro. |
| RNF10 | Acessibilidade | Página pública e fluxo de inscrição WCAG 2.1 AA. |
| RNF11 | Mobile | Fluxo de inscrição e check-in utilizáveis em tela de 360 px. |
| RNF12 | Idioma e formatos | pt-BR, BRL, fuso por evento; estrutura preparada para i18n. |

---

## 7. Regras de negócio transversais

1. **Idade** é sempre calculada no servidor a partir da data de nascimento e da data de referência da divisão.
2. **Menor de idade** = menos de 18 anos na data do evento. Criança (LGPD art. 14) = menos de 12 anos: exige
   consentimento específico de um dos pais ou responsável, registrado com o documento aceito.
3. **Dinheiro** em centavos inteiros; arredondamento de percentuais para baixo no desconto e para cima na taxa,
   sempre por item, nunca no total.
4. **Preço** = preço do lote vigente da divisão (ou categoria, se ela sobrescrever) − desconto do cupom + taxa de
   serviço repassada ao atleta (se a organização escolher repassar). O resultado nunca é negativo.
5. **Reembolso** nunca excede o valor efetivamente pago pelo item, descontados reembolsos anteriores.
6. **Exclusão** administrativa de pedidos, pagamentos, inscrições confirmadas e auditoria não existe: usa-se
   cancelamento. Eliminação por solicitação do titular anonimiza os dados pessoais e preserva os registros financeiros.

---

## 8. Critérios de aceite do MVP

O MVP está pronto quando o roteiro abaixo roda de ponta a ponta em teste automatizado (Playwright) e manualmente em
homologação com o gateway em modo sandbox:

1. Organizador cria organização, ativa MFA, convida um membro de credenciamento restrito a um evento.
2. Cria um evento de corrida a partir do modelo (5 km e 10 km, faixas etárias), adiciona um campo "tamanho de camisa",
   dois lotes e um cupom de 10%.
3. Publica o evento (bloqueado antes de anexar regulamento e termo).
4. Atleta adulto se inscreve nos 10 km com cupom e paga por Pix; a inscrição só fica `CONFIRMED` após o webhook.
5. Responsável inscreve um menor de 15 anos nos 5 km no mesmo pedido.
6. Webhook duplicado e webhook fora de ordem não alteram o resultado.
7. Pagamento aprovado após a reserva vencer com o lote esgotado gera reembolso automático.
8. Painel financeiro mostra vendido, taxas, recebido e disponível batendo com o ledger.
9. Usuário de outra organização recebe `404` ao tentar acessar o evento, a inscrição e a exportação por ID direto.
10. Credenciamento faz check-in pelo QR; segunda leitura mostra "já credenciado".
11. Atleta vê as duas inscrições no portal e pede cancelamento; financeiro aprova o reembolso parcial.
12. Toda a sequência aparece na trilha de auditoria.

---

## 9. Métricas de sucesso

| Métrica | Alvo inicial |
|---|---|
| Tempo para publicar o primeiro evento | < 30 min |
| Conversão do início do formulário ao pagamento aprovado | > 60% |
| Inscrições vendidas acima da capacidade | 0 |
| Pagamentos aprovados sem inscrição confirmada após 5 min | 0 |
| Chamados de suporte por 1.000 inscrições | < 15 |
| Retenção de organizadores (2º evento em 12 meses) | > 70% |

---

## 10. Questões em aberto

| # | Questão | Dono |
|---|---|---|
| Q1 | ~~Qual gateway (Pagar.me, Asaas, Mercado Pago, Stripe BR)?~~ **Decidido: Asaas** (ADR-0026), em 2026-12-22. | Produto + Financeiro |
| Q2 | ~~A plataforma é intermediadora de pagamentos (recebe e repassa) ou o organizador recebe direto via subconta?~~ **Decidido (ADR-0028):** a plataforma recebe e repassa em 2 dias úteis após o valor ficar disponível; validação regulatória e fiscal pendente com o jurídico. | Jurídico |
| Q3 | Papel LGPD da plataforma por tratamento (operador vs. controlador), especialmente no portal do atleta. | Jurídico |
| Q4 | Taxa de serviço repassada ao atleta é padrão ou opção do organizador? | Comercial |
| Q5 | Política padrão de cancelamento sugerida aos organizadores (CDC art. 49 em vendas online). | Jurídico |
