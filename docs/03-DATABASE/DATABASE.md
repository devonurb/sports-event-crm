# Modelo de Dados

**Versão:** 0.1 (rascunho) · Banco: PostgreSQL 16 · ORM: Prisma · Schema executável:
[`apps/api/prisma/schema.prisma`](../../apps/api/prisma/schema.prisma)

## 1. Princípios

1. **Três níveis**: plataforma (sem `organization_id`), organização (todo dado operacional) e evento.
2. **Toda tabela de tenant tem `organization_id NOT NULL`**, inclusive as filhas (ex.: `order_items`), para que a RLS
   seja uma comparação simples e não dependa de joins.
3. **UUID v7** como chave técnica (ordenável, bom para índices); códigos públicos separados.
4. **Dinheiro em `BIGINT` centavos** + `currency CHAR(3)`; nenhuma coluna monetária é `float`/`numeric` sem escala.
5. **Imutabilidade onde há valor histórico**: versões de categoria, versões de documento, aceites, ledger, histórico
   de status, eventos do gateway e auditoria são somente-inserção (`UPDATE`/`DELETE` revogados do papel da aplicação).
6. **Sem exclusão física** de pedidos, pagamentos, inscrições e auditoria. Demais entidades usam `archived_at` quando
   fizer sentido.
7. **Dados pessoais concentrados** em `participants`, `registration_answers` e `participant_documents`, o que torna a
   anonimização (LGPD) uma operação localizada.

## 2. Mapa das entidades

```
PLATAFORMA                       ORGANIZAÇÃO
users ─────────┐                 organizations
athlete_accounts│                 ├─ memberships ── membership_events
sports          │                 ├─ roles ── role_permissions
sport_templates └── memberships ──┘
permissions (catálogo)            ├─ events
plans, subscriptions              │   ├─ form_fields
payment_provider_events           │   ├─ event_documents ── document_versions
                                  │   ├─ divisions ── division_versions
                                  │   │   ├─ categories ── category_versions
                                  │   │   └─ batches
                                  │   ├─ coupons
                                  │   └─ inventory (vagas por divisão / categoria / lote)
                                  ├─ participants ── participant_documents
                                  ├─ orders ── order_items
                                  │   ├─ reservations
                                  │   └─ payments ── refunds
                                  ├─ registrations
                                  │   ├─ registration_holders (participantes/equipe)
                                  │   ├─ registration_categories
                                  │   ├─ registration_answers
                                  │   ├─ registration_status_history
                                  │   └─ checkins
                                  ├─ consent_records
                                  ├─ ledger_entries
                                  ├─ data_subject_requests
                                  ├─ notifications
                                  └─ audit_logs
```

## 3. Decisões que vão além do documento de arquitetura

| # | Decisão | Por quê |
|---|---|---|
| D1 | **`users` (equipe das organizações) e `athlete_accounts` (portal do atleta) são tabelas separadas.** | Superfícies de risco diferentes: equipe tem MFA, papéis e acesso a dados de terceiros; atleta só vê a si mesmo. Uma pessoa pode ter as duas contas. |
| D2 | **`participants` pertence à organização**; o vínculo com o atleta global é `participants.athlete_account_id` opcional. | O portal lista inscrições de várias organizações juntando por `athlete_account_id`, mas nenhuma organização enxerga linhas de outra. Atende "o cadastro central do atleta não dá acesso automático a todos os organizadores". |
| D3 | **Tabela `inventory`** com contadores `capacity`, `reserved`, `sold` por divisão, categoria e lote. | Controle de vagas por `UPDATE` atômico condicional (§5), sem `SELECT COUNT(*)` sob concorrência. |
| D4 | **`reservations`** separada da inscrição, com `expires_at`. | A vaga tem ciclo próprio (reservada → convertida/liberada) e é o que o job de expiração varre. |
| D5 | **Versões imutáveis** de divisão, categoria e documento. | Fotografia das regras e dos termos aceitos. |
| D6 | **Ledger de partidas dobradas simplificado** (`ledger_entries`) para dinheiro e obrigações. | Saldos derivados de lançamentos, nunca editáveis (PRD RF49). |
| D7 | **`payment_provider_events`** é tabela de plataforma (sem tenant). | O webhook chega antes de sabermos a organização; o tenant é resolvido pelo `payment` correspondente. |

## 4. Estrutura esportiva

Ver [SPORTS-ENGINE.md](../02-ARCHITECTURE/SPORTS-ENGINE.md). Pontos de modelagem:

- `divisions` (identidade, nome, ordem, `entry_type`) + `division_versions` (`eligibility JSONB`, `team_config JSONB`,
  `age_reference`, `age_reference_date`, `published_at`). `divisions.current_version_id` aponta a vigente.
- `categories` (`kind ENTRY|CLASSIFICATION`, `classification_group`) + `category_versions`
  (`eligibility JSONB`, `price_override_cents`, `capacity`).
- `form_fields` (`key`, `type`, `options JSONB`, `required`, `data_class COMMON|SENSITIVE|HEALTH`, `purpose`,
  `usable_in_rules`, `division_id` opcional). `UNIQUE (event_id, key)`.
- `registration_categories (registration_id, category_version_id, assigned_by SYSTEM|PARTICIPANT|STAFF)`, com
  `UNIQUE (registration_id, classification_group)` para classificação.
- `registrations.facts_snapshot JSONB`: fatos usados na avaliação.
- Versões (ADR-0024): a vigente é editada no lugar até ser usada por uma inscrição; depois nasce a seguinte. Os
  gatilhos `crm_forbid_used_division_version` e `crm_forbid_used_category_version` recusam `UPDATE`/`DELETE` de versão
  referenciada. `divisions`, `categories`, `form_fields` e `events` têm `version` para `ETag`/`If-Match`.
- Nomes de divisão (por evento) e de categoria (por divisão) são únicos sem diferenciar maiúsculas entre os não
  arquivados (índices únicos parciais sobre `lower(name)`). `form_fields` tem CHECK de saúde fora de regras e de formato
  da chave.
- `sports` é semeada pela migração com ids fixos (ADR-0023); `app_user` e `app_worker` só leem `sports` e
  `sport_templates`. O slug do evento é único na plataforma: a checagem antes de gravar usa
  `crm_event_slug_taken(slug)` (`SECURITY DEFINER`), porque a RLS esconde os eventos das outras organizações.

## 5. Vagas e concorrência

### 5.1. Inventário

```sql
CREATE TABLE inventory (
  id              uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  event_id        uuid NOT NULL,
  scope           text NOT NULL CHECK (scope IN ('EVENT','DIVISION','CATEGORY','BATCH')),
  scope_id        uuid NOT NULL,
  capacity        integer,                       -- NULL = ilimitado
  reserved        integer NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  sold            integer NOT NULL DEFAULT 0 CHECK (sold >= 0),
  CHECK (capacity IS NULL OR reserved + sold <= capacity),
  UNIQUE (scope, scope_id)
);
```

O `CHECK` é a **última barreira**: mesmo um bug na aplicação não consegue gravar overselling.

### 5.2. Reservar

Dentro da transação que cria o pedido, para cada escopo afetado, **sempre na mesma ordem** — `EVENT`, `DIVISION`,
`CATEGORY`, `BATCH`, depois `scope_id` — para evitar deadlock. A linha `EVENT` existe para todo evento (capacidade nula =
ilimitado) e é reservada primeiro: ela serializa os pedidos do evento, e a checagem de duplicidade vem logo depois
dela (ADR-0027). Uma leitura simples da linha `EVENT` antes de tudo recusa evento já lotado sem esperar a trava.

```sql
UPDATE inventory
   SET reserved = reserved + $qty
 WHERE scope = $scope AND scope_id = $id
   AND (capacity IS NULL OR reserved + sold + $qty <= capacity)
RETURNING id;
```

Zero linhas retornadas → `409 SOLD_OUT` e rollback da transação inteira (nenhuma reserva parcial). Depois insere
`reservations (order_id, inventory_id, qty, expires_at, status = ACTIVE)`.

Por que não `SELECT ... FOR UPDATE` + contagem: o `UPDATE` condicional faz leitura e escrita em uma operação sob o
lock de linha, com menos ida e volta e sem janela entre ler e escrever.

**Gargalo conhecido**: a linha do evento (e a do lote promocional) vira ponto quente na abertura. 500 pedidos/min (RNF05) ≈ 8/s, bem
abaixo do limite de uma linha com transações curtas. No pico, sem conexão livre no prazo, a API responde `503` com
`Retry-After` e o cliente repete com a mesma chave de idempotência (S5-10: 2.000 tentativas para 100 vagas → 100
reservas, nenhum erro 500). Se um dia não bastar: fila de entrada por evento no Redis antes do banco, mantendo o banco
como autoridade.

### 5.3. Converter, liberar, expirar

| Evento | Operação em `inventory` | `reservations.status` |
|---|---|---|
| Pagamento aprovado com reserva ativa | `reserved -= q, sold += q` | `CONVERTED` |
| Pedido cancelado / pagamento recusado | `reserved -= q` | `RELEASED` |
| Job de expiração (a cada 30 s, `FOR UPDATE SKIP LOCKED`, lotes de 200; função `crm_expire_orders`) | `reserved -= q`; cupom `used_count -= 1` | `EXPIRED` |
| Pagamento aprovado com reserva já expirada | tenta `sold += q` com a condição de capacidade; se falhar → reembolso automático (PRD RF45) | `EXPIRED` permanece |
| Cancelamento/reembolso de inscrição confirmada | `sold -= q` | — |

O job e o webhook competem pela mesma reserva; ambos fazem `UPDATE reservations SET status = ... WHERE id = $1 AND
status = 'ACTIVE'` e só mexem no inventário se a linha foi alterada. Quem chega depois vê zero linhas e segue o outro
caminho.

### 5.4. Lote vigente

Lote é escolhido na criação do pedido: primeiro lote `active` da divisão, por `sort_order`, com
`starts_at <= now() < ends_at` e saldo no seu inventário. A reserva consome o lote e a divisão; o preço fica gravado em
`order_items.unit_price_cents` com `batch_id`. Mudar o preço do lote depois não afeta pedidos existentes.

## 6. Pedidos, pagamentos e webhooks

```
orders (status: OPEN → PAID | EXPIRED | CANCELLED | PARTIALLY_REFUNDED | REFUNDED)
 ├─ order_items (1 por inscrição; unit_price, discount, service_fee, total — todos em centavos)
 ├─ reservations
 └─ payments (status: CREATED → PENDING → APPROVED | FAILED | EXPIRED → [REFUNDED | CHARGEBACK])
      └─ refunds (status: REQUESTED → PROCESSING → SUCCEEDED | FAILED)
```

- `orders.idempotency_key` com `UNIQUE (organization_id, idempotency_key)`: o mesmo clique enviado duas vezes devolve o
  mesmo pedido.
- `payments (provider, provider_payment_id)` único.
- Um pedido pode ter várias tentativas de pagamento (Pix expirou, tentou cartão); no máximo **um** `APPROVED`
  (índice único parcial `WHERE status = 'APPROVED'`). Um segundo aprovado (pagamento duplicado real) é registrado como
  `APPROVED_DUPLICATE` e reembolsado automaticamente.

### 6.1. Processamento de webhook

```
1. Validar assinatura (ou buscar o recurso no gateway se o provedor não assina). Inválido → 401, nada gravado.
2. INSERT INTO payment_provider_events (provider, provider_event_id, payload, received_at)
   ON CONFLICT (provider, provider_event_id) DO NOTHING  → duplicado: responde 200 e para.
3. Responde 200 imediatamente; enfileira job process-provider-event(id).
4. Job: SELECT ... FOR UPDATE no payment; aplica a transição só se ela avança a máquina de estados
   (APPROVED não volta para PENDING) → resolve ordem trocada.
5. Na mesma transação: converte reservas, confirma inscrições, grava ledger, status_history e outbox de notificações.
6. Marca o evento como PROCESSED (ou FAILED com erro e tentativas; reprocessável pelo painel).
```

Notificações saem por **outbox** (`notifications` gravada na transação, enviada pelo worker), para nunca mandar
"inscrição confirmada" de uma transação que fez rollback.

Detalhes do outbox (S1, ADR-0018):

- `notifications.organization_id` é opcional: e-mails de conta (verificação, redefinição de senha) são da plataforma,
  gravados **sem** contexto de organização (política `platform_notification_insert`). A aplicação não lê essas linhas
  (não há política `SELECT` para elas), por isso a inserção usa `INSERT` sem `RETURNING`.
- Segredos do e-mail (o token do link) ficam em `payload.sealed`, cifrados com AES-256-GCM pelo keyring da plataforma
  (`ENCRYPTION_KEYS`), com AAD `notifications.payload:<id>`. O worker apaga `sealed` assim que o envio termina
  (sucesso ou falha definitiva).
- O worker (papel `app_worker`, política `outbox_dispatch`) pega lotes com `FOR UPDATE SKIP LOCKED` por
  `(status, next_attempt_at)`, uma transação por mensagem. Entrega **pelo menos uma vez**: se o processo cair entre o
  envio SMTP e o commit, o e-mail pode sair duas vezes. Novas tentativas: 30 s · 2^(n−1), no máximo 1 h, até
  `OUTBOX_MAX_ATTEMPTS`; o banco guarda só a classe do erro, nunca a mensagem do servidor SMTP.

### 6.2. Tokens de conta

`user_tokens` guarda tokens de verificação de e-mail (24 h) e de redefinição de senha (1 h): só o SHA-256
(`token_hash` único), `expires_at`, `used_at`. Emitir um token invalida os anteriores do mesmo propósito; o consumo é
atômico (`UPDATE … WHERE used_at IS NULL AND expires_at > now()`). `sessions` guarda o SHA-256 do token de sessão,
`last_seen_at` (atualizado no máximo uma vez por minuto), `mfa_verified_at` e `revoked_at`. `users.mfa_secret` é
cifrado pelo keyring (AAD `users.mfa_secret:<id>`); `users.mfa_last_used_step` impede reutilizar um código TOTP.

## 7. Ledger financeiro

```sql
CREATE TABLE ledger_entries (
  id              uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  event_id        uuid,
  transaction_id  uuid NOT NULL,       -- agrupa as partidas de um mesmo fato
  account         text NOT NULL,       -- ver tabela abaixo
  amount_cents    bigint NOT NULL,     -- positivo = débito, negativo = crédito
  currency        char(3) NOT NULL DEFAULT 'BRL',
  source_type     text NOT NULL,       -- PAYMENT | REFUND | CHARGEBACK | PAYOUT | ADJUSTMENT
  source_id       uuid NOT NULL,
  occurred_at     timestamptz NOT NULL,
  created_at      timestamptz NOT NULL DEFAULT now()
);
-- Invariante verificada por trigger de constraint diferida: SUM(amount_cents) por transaction_id = 0.
```

**[Decisão]** O ledger registra **dinheiro sob custódia e obrigações** (perspectiva da plataforma). Fatos comerciais
— preço de tabela, descontos, taxa de serviço — já estão gravados de forma imutável em `order_items` e `payments` e
não são duplicados no ledger.

| Conta | Significado |
|---|---|
| `gateway_receivable` | A receber do gateway (aprovado, ainda não liquidado), já líquido da taxa do gateway |
| `gateway_settled` | Liquidado pelo gateway na conta da plataforma |
| `platform_fee` | Receita da plataforma (taxa de serviço) |
| `organizer_payable` | Devido ao organizador |
| `chargeback_loss` | Perda por contestação ainda não recuperada |
| `adjustments` | Ajustes manuais, sempre com motivo |

Exemplo — inscrição de tabela R$ 100,00, cupom de R$ 10,00 (cobrado R$ 90,00), taxa do gateway R$ 0,90 e taxa da
plataforma R$ 7,20, ambas suportadas pelo organizador:

| Fato | Conta | Valor (centavos) |
|---|---|---|
| Pagamento aprovado | `gateway_receivable` | +8910 (= 9000 − 90) |
| | `platform_fee` | −720 |
| | `organizer_payable` | −8190 (= 9000 − 90 − 720) |
| Liquidação pelo gateway | `gateway_settled` | +8910 |
| | `gateway_receivable` | −8910 |
| Repasse ao organizador | `organizer_payable` | +8190 |
| | `gateway_settled` | −8190 (saída de caixa) |

Cada bloco soma zero. Reembolso inverte proporcionalmente as partidas do pagamento original (a política define se a
taxa da plataforma é devolvida). Correção nunca edita linha: lança uma transação `ADJUSTMENT` com o motivo.

Origem de cada número do painel (PRD RF48):

| Número | Origem |
|---|---|
| Vendido (bruto), descontos, taxa de serviço | `order_items` de inscrições confirmadas |
| Taxa do gateway | `payments.gateway_fee_cents` aprovados |
| Reembolsos, chargebacks | `refunds` concluídos, `payments` em `CHARGEBACK` |
| A receber (e data prevista) | saldo de `gateway_receivable` + `payments.expected_settlement_at` |
| Recebido | soma das entradas (lançamentos positivos) em `gateway_settled` |
| Disponível para repasse | parcela de `organizer_payable` cujos pagamentos já foram liquidados |
| Repassado | débitos em `organizer_payable` com `source_type = PAYOUT` |

## 8. Multi-tenancy e Row-Level Security

### 8.1. Contexto por transação

A aplicação conecta com o usuário `crm_app`, membro do papel `app_user` (**sem** `BYPASSRLS`, não é dono das tabelas;
o dono é `crm_migrator`, usado só nas migrações). Toda transação de requisição autenticada começa com:

```sql
SELECT set_config('app.organization_id', $1, true);   -- true = local à transação
SELECT set_config('app.user_id', $2, true);
```

O `organization_id` vem da **membership validada no servidor** a partir da sessão e do cabeçalho/rota da organização
ativa; nunca do corpo da requisição. No NestJS, um interceptor abre `prisma.$transaction` e chama `set_config`
antes do handler; repositórios recebem o cliente da transação.

### 8.2. Política padrão

```sql
ALTER TABLE registrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE registrations FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON registrations
  USING      (organization_id = crm_current_org())
  WITH CHECK (organization_id = crm_current_org());

-- crm_current_org() = NULLIF(current_setting('app.organization_id', true), '')::uuid
```

Sem contexto, `crm_current_org()` retorna `NULL`, a comparação é `NULL` e **nenhuma linha** aparece: falha
fechada. O `NULLIF` é necessário: depois que a variável foi definida uma vez na conexão (mesmo com `set_config` local
à transação), `current_setting` passa a devolver `''` em vez de `NULL`, e `''::uuid` geraria erro em vez de
esconder as linhas. Implementação: migração `20261214000100_roles_and_rls` (função `crm_enable_tenant_rls`); ver
ADR-0015. A migração que cria a tabela gera a política; um teste de CI lista toda tabela com coluna `organization_id`
e falha se alguma não tiver RLS habilitada e forçada.

### 8.3. Caminhos sem tenant

| Caminho | Como acessa |
|---|---|
| Página pública do evento | `crm_public_event(slug)` e `crm_public_document_version(id)` (`SECURITY DEFINER`) dizem só a organização do evento visível; a leitura roda com o contexto dela, em transação `READ ONLY`, e projeta só campos públicos (ADR-0025). O papel `app_public` não é usado. |
| Webhook / workers | Papel `app_worker`; o job resolve a organização pelo registro (`payments.organization_id`) e só então faz `set_config`. |
| Portal do atleta | Política adicional `USING (athlete_account_id = current_setting('app.athlete_account_id', true)::uuid)` em `participants`, `registrations` e `orders`, somente leitura. |
| Painel, antes de escolher a organização | Só `app.user_id`: políticas `own_memberships` (memberships da própria pessoa), `member_organizations` e `member_roles` (organizações e papéis das memberships ATIVAS dela), somente leitura. Usado por `GET /account` e para resolver `/orgs/{slug}`. |
| Aceite de convite | O token traz o id da organização (ADR-0020); o aceite roda com o contexto dela. |
| Conflito de unicidade ao criar organização | Com RLS, o Postgres omite o detalhe da violação; a função `crm_organization_conflict(slug, document_hash, code_prefix)` (`SECURITY DEFINER`, migração `20261216000000_rbac`) diz só qual campo já existe. |
| Superadmin em modo suporte | Mesma política de tenant, com `app.organization_id` da organização acessada + linha em `support_sessions` com validade; auditado. |

A RLS é a **segunda** barreira. A primeira continua sendo o repositório filtrar por `organization_id` e as policies
de autorização do NestJS por papel/evento. Erros de autorização por objeto retornam **404**, não 403, para não confirmar
a existência do recurso.

## 9. Identificadores públicos

| Uso | Formato | Geração |
|---|---|---|
| Código da inscrição | `{PREFIXO_EVENTO}-{6 dígitos}` (ex.: `CDC27-004821`) | Sequência **por evento** em `event_counters`, com deslocamento inicial aleatório; prefixo único por organização. Não é segredo e não autoriza nada sozinho. |
| QR Code | 128 bits aleatórios em base64url | `registrations.checkin_token`, `UNIQUE`, rotacionável. |
| Pedido para o atleta | `orders.public_token` (128 bits) | Link de acompanhamento do pedido sem login. |

## 10. LGPD no modelo

| Mecanismo | Implementação |
|---|---|
| Classe do dado | `form_fields.data_class`; respostas `HEALTH` ficam em `registration_answers.value_encrypted` (criptografia na aplicação com chave por organização no KMS), demais em `value JSONB`. |
| Retenção | `retention_policies (organization_id, data_class, days_after_event)`; job diário anonimiza o que venceu. |
| Anonimização | Substitui nome, documento, contatos e respostas por marcadores; mantém `participants.id`, valores financeiros e agregados. Registrada em `data_subject_requests` e `audit_logs`. |
| Aceites | `consent_records (subject_participant_id, granted_by_participant_id, document_version_id, purpose, legal_basis, granted_at, revoked_at, ip, user_agent)`; `granted_by` ≠ `subject` para menores. |
| Responsável legal | `guardianships (organization_id, guardian_participant_id, minor_participant_id, relationship, declared_at)`. |
| Auditoria de leitura | Visualização de respostas `HEALTH` e download de `participant_documents` geram `audit_logs` com `action = 'READ_SENSITIVE'`. |

## 11. Índices essenciais

| Tabela | Índice | Uso |
|---|---|---|
| `registrations` | `(organization_id, event_id, status)` | Listagens e contadores |
| `registrations` | `(event_id, code)` único | Busca por código |
| `registrations` | `checkin_token` único | Check-in |
| `participants` | `(organization_id, document_hash)` único parcial | Deduplicação por CPF sem expor CPF em índice legível |
| `participants` | `(organization_id, lower(unaccent(full_name)) gin_trgm_ops)` | Busca por nome |
| `reservations` | `(expires_at) WHERE status = 'ACTIVE'` | Job de expiração |
| `payments` | `(provider, provider_payment_id)` único | Webhook |
| `payment_provider_events` | `(provider, provider_event_id)` único | Idempotência |
| `ledger_entries` | `(organization_id, event_id, account)` | Painel financeiro |
| `audit_logs` | `(organization_id, created_at DESC)`, `(organization_id, entity_type, entity_id)` | Linha do tempo |

`document_hash` = HMAC-SHA256 do CPF normalizado com chave da plataforma: permite busca exata e deduplicação sem
guardar o CPF em claro no índice. O CPF em si fica criptografado em `document_encrypted`; a interface mostra
`***.456.789-**`.

## 12. Migrações

- Prisma Migrate para o schema; RLS, policies, triggers, índices parciais/trigram e `REVOKE` em SQL puro dentro das
  migrações (`prisma migrate dev --create-only` e edição do `migration.sql`).
- Migrações expansivas primeiro (adicionar coluna/tabela), código depois, remoção em release posterior.
- CI aplica as migrações em banco vazio e roda o teste de cobertura de RLS (§8.2).
