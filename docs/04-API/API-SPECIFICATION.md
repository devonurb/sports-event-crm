# Especificação da API

**Versão:** 0.1 (rascunho) · Relacionado: [PRD](../01-PRODUCT/PRD.md), [RBAC](../05-SECURITY/RBAC.md),
[DATABASE](../03-DATABASE/DATABASE.md), [SPORTS-ENGINE](../02-ARCHITECTURE/SPORTS-ENGINE.md)

Este documento é o contrato entre frontend, backend e integrações. O OpenAPI gerado pelo backend (§13) é a referência
detalhada de cada campo; quando os dois divergirem, este documento define a intenção e o OpenAPI deve ser corrigido.

## 1. Superfícies

| Superfície | Prefixo | Quem usa | Autenticação |
|---|---|---|---|
| **Organização** | `/api/v1/orgs/{orgSlug}/…` | Painel do organizador | Sessão de equipe + RBAC |
| **Conta de equipe** | `/api/v1/auth/…`, `/api/v1/account/…` | Login, MFA, troca de organização | Sessão de equipe |
| **Pública** | `/api/v1/public/…` | Página do evento e fluxo de inscrição | Nenhuma (token de pedido onde indicado) |
| **Atleta** | `/api/v1/me/…` | Portal do atleta | Sessão de atleta |
| **Plataforma** | `/api/v1/platform/…` | Operador do SaaS | Sessão de equipe + permissão de plataforma + MFA |
| **Webhooks de entrada** | `/api/v1/webhooks/{provider}` | Gateway de pagamento, provedor de e-mail | Assinatura do provedor |

**[Decisão]** A organização ativa faz parte da **rota** (`orgSlug`), não de um cabeçalho nem do corpo. A rota é
legível nos logs, funciona com links compartilhados entre membros da equipe e não deixa o cliente "escolher" um tenant
em um campo que poderia ser esquecido. A membership é validada no servidor em toda requisição (RBAC §9.1).

As rotas do documento de arquitetura (`POST /events`, `GET /registrations`…) existem com estes mesmos nomes, mas
abaixo do prefixo da organização.

## 2. Convenções

### 2.1. Formato

| Tema | Regra |
|---|---|
| Codificação | `application/json; charset=utf-8`. Exportações e uploads são exceções documentadas. |
| Nomes | `camelCase` nos campos JSON; recursos no plural e em inglês nas rotas (`/registrations`). |
| IDs | UUID em texto. Códigos públicos (`CDC27-004821`) aparecem em `code`, nunca no lugar de `id`. |
| Data e hora | ISO 8601 com fuso: `2027-05-16T07:00:00-03:00`. O servidor devolve sempre em UTC (`Z`) mais o `timezone` do evento quando relevante. |
| Data civil | `YYYY-MM-DD` (data de nascimento, data de referência de idade). Nunca com horário. |
| Dinheiro | Objeto `{ "amount": 9000, "currency": "BRL" }`, `amount` inteiro em centavos. Nunca decimal. |
| Percentuais | Pontos-base inteiros (`1000` = 10%), campo com sufixo `Bps`. |
| Enums | `UPPER_SNAKE_CASE`, iguais aos do schema. Clientes devem tolerar valores novos. |
| Nulos | Campo ausente e `null` significam a mesma coisa na resposta. No `PATCH`, `null` apaga e ausente mantém. |
| Campos extras | Requisição com campo não declarado → `400 VALIDATION_FAILED` (não é ignorado silenciosamente). |

### 2.2. Envelope

Sucesso:

```json
{
  "data": { "id": "0193f2c4-…", "code": "CDC27-004821", "status": "CONFIRMED" },
  "meta": { "requestId": "req_01JF…" }
}
```

Listas:

```json
{
  "data": [ … ],
  "meta": { "requestId": "req_01JF…", "nextCursor": "eyJjIjoi…", "total": 1284 }
}
```

**[Decisão]** O exemplo do documento de arquitetura tinha `"success": true`. Removemos: o status HTTP já diz isso, e
um campo redundante abre espaço para respostas contraditórias (`200` com `success: false`).

### 2.3. Erros

Formato Problem Details (RFC 9457), `Content-Type: application/problem+json`:

```json
{
  "type": "https://docs.sportscrm.app/errors/SOLD_OUT",
  "title": "Não há mais vagas nesta divisão",
  "status": 409,
  "code": "SOLD_OUT",
  "detail": "A divisão 10 km esgotou enquanto o pedido era criado.",
  "requestId": "req_01JF…",
  "errors": [
    { "path": "items[0].divisionId", "code": "SOLD_OUT", "message": "Esgotado" }
  ]
}
```

`code` é estável e é o que o cliente deve tratar; `title` e `detail` são para pessoas e podem mudar. Nenhum erro
expõe stack trace, SQL, nome de tabela ou dado de outro tenant.

| HTTP | `code` | Quando |
|---|---|---|
| 400 | `VALIDATION_FAILED` | Formato, tipo, campo obrigatório, campo desconhecido |
| 401 | `UNAUTHENTICATED` | Sem sessão ou sessão expirada |
| 401 | `STEP_UP_REQUIRED` | Ação exige MFA verificado há ≤ 10 min (RBAC §6) |
| 401 | `INVALID_CREDENTIALS` | E-mail ou senha incorretos (mesma resposta se o e-mail não existe) |
| 401 | `MFA_CODE_INVALID` | Código TOTP ou de recuperação inválido ou já usado |
| 403 | `FORBIDDEN` | Recurso visível, ação negada (RBAC §1.6); conceder permissão que não tem traz `errors[].code = ESCALATION` (R3) |
| 403 | `CSRF_FAILED` | Token CSRF ausente ou inválido, ou `Origin` não permitido |
| 403 | `MFA_REQUIRED` | Ação exige MFA e a conta não o ativou |
| 403 | `EMAIL_NOT_VERIFIED` | Login com e-mail ainda não confirmado (só depois da senha correta) |
| 404 | `NOT_FOUND` | Inexistente **ou** fora do alcance do usuário |
| 409 | `SOLD_OUT` | Sem vaga em algum escopo (evento, divisão, categoria, lote) |
| 409 | `INVALID_STATE_TRANSITION` | Ex.: reembolsar inscrição `PENDING` |
| 409 | `DUPLICATE_REGISTRATION` | Participante já inscrito na divisão (PRD RF39) |
| 409 | `IDEMPOTENCY_KEY_IN_USE` | Mesma chave ainda em processamento |
| 412 | `PRECONDITION_FAILED` | `If-Match` não confere (§2.6) |
| 422 | `NOT_ELIGIBLE` | Regras do motor de modalidades recusaram; `errors[].reasons` traz os motivos |
| 422 | `REGISTRATION_CLOSED` | Fora da janela, pausado ou evento não publicado |
| 422 | `COUPON_INVALID` | Inexistente, expirado, esgotado, não aplicável (o motivo exato não é revelado ao público) |
| 422 | `IDEMPOTENCY_KEY_REUSED` | Mesma chave com corpo diferente |
| 422 | `TOKEN_INVALID` | Token de link de e-mail inexistente, expirado ou já usado |
| 422 | `BUSINESS_RULE` | Outras regras, com `errors[].code` específico: `SLUG_TAKEN`, `ORGANIZATION_EXISTS`, `ALREADY_MEMBER`, `SELF_CHANGE`, `LAST_OWNER`, `ROLE_NOT_EVENT_SCOPABLE`, `ROLE_LOCKED`, `ROLE_IN_USE`, `EVENT_NOT_FOUND` |
| 423 | `ORGANIZATION_SUSPENDED` | RBAC §8.1 |
| 429 | `RATE_LIMITED` | §2.8 |
| 502 | `PROVIDER_UNAVAILABLE` | Gateway ou provedor externo falhou; nada foi cobrado |
| 503 | `SERVICE_UNAVAILABLE` | Dependência interna fora (ex.: Redis dos limites de login, ADR-0017) |

Senha recusada por constar em vazamentos conhecidos: `400 VALIDATION_FAILED` com `errors[{ path, code:
"PASSWORD_BREACHED" }]`.

### 2.4. Paginação, filtros e ordenação

- **Paginação por cursor** (keyset) em todas as listas: `?limit=50&cursor=…`. `limit` padrão 50, máximo 200. O cursor
  é opaco e assinado.
- `total` só vem com `?includeTotal=true` e nas listas onde a contagem é barata (inscrições de um evento usa
  `inventory`; participantes conta com limite de 10.000 e devolve `"totalCapped": true` acima disso).
- **Filtros**: `?filter[status]=CONFIRMED,PENDING&filter[divisionId]=…&filter[createdAt][gte]=2027-01-01`. Cada
  lista declara os filtros permitidos; filtro desconhecido → `400`.
- **Busca textual**: `?q=` (nome, código; CPF somente completo, RBAC §5).
- **Ordenação**: `?sort=-createdAt,name`. Somente campos declarados por lista; o desempate é sempre por `id`.

### 2.5. Idempotência

Operações que criam dinheiro, vaga ou efeito externo **exigem** o cabeçalho `Idempotency-Key` (UUID gerado pelo
cliente). Sem ele → `400`.

| Comportamento | Resultado |
|---|---|
| Primeira chamada | Processa e guarda (chave + hash do corpo + resposta) por 24 h, por superfície e ator |
| Repetição com mesmo corpo, já concluída | Devolve a resposta original, com `Idempotent-Replayed: true` |
| Repetição enquanto a original roda | `409 IDEMPOTENCY_KEY_IN_USE` com `Retry-After` |
| Mesma chave, corpo diferente | `422 IDEMPOTENCY_KEY_REUSED` |

Exigida em: criar pedido, iniciar pagamento, reembolso, inscrição manual, importação, check-in, cortesia, transferência,
troca de categoria, cancelamento de evento, repasse.

### 2.6. Concorrência otimista

Recursos de configuração editados por várias pessoas (evento, divisão, categoria, lote, cupom, papel) devolvem `ETag`.
`PATCH`/`PUT`/`DELETE` neles exigem `If-Match`; versão diferente → `412 PRECONDITION_FAILED`, e o cliente recarrega.
Sem `If-Match` → `428`.

### 2.7. Rastreamento

- O cliente pode enviar `X-Request-Id` (até 64 caracteres seguros); senão o servidor gera. Volta no cabeçalho, em
  `meta.requestId`, nos erros, nos logs, nos jobs e nas notificações derivadas da requisição.

### 2.8. Limites de requisição

| Alvo | Limite padrão | Chave |
|---|---|---|
| Login de equipe | 5 falhas / 15 min | HMAC(e-mail) + IP |
| Login de equipe (conta) | a cada 10 falhas / h: bloqueio de 1 min, 4 min, 16 min… até 1 h | HMAC(e-mail) |
| Código MFA | 5 falhas / 15 min | usuário |
| Cadastro | 10 / h | IP |
| Reenvio de verificação | 20 / h por IP, 3 / h por e-mail | IP, e-mail |
| Esqueci a senha | 20 / h por IP, 3 / h por e-mail | IP, e-mail |
| Código do portal do atleta | 3 / 15 min por e-mail, 20 / h por IP | e-mail, IP |
| Criar pedido (público) | 10 / min por IP, 5 / 10 min por documento | IP, `document_hash` |
| Validar cupom (público) | 20 / 10 min por IP | IP (contra força bruta de códigos) |
| Check-in | 120 / min por operador | usuário |
| API autenticada geral | 600 / min por usuário | usuário |
| Exportações | 10 / h por usuário | usuário |

Respostas trazem `RateLimit-Limit`, `RateLimit-Remaining`, `RateLimit-Reset`; `429` traz `Retry-After`. Na abertura de
inscrições de eventos grandes, o criar pedido público aceita um desafio anti-robô (Cloudflare Turnstile ou
equivalente) ativado por evento: `challengeToken` no corpo.

## 3. Autenticação e sessão

### 3.1. Equipe

| Método e rota | Descrição |
|---|---|
| `GET /auth/csrf` | Emite o cookie `__Host-csrf` e devolve `{ csrfToken }` (anônimo ou vinculado à sessão) |
| `POST /auth/signup` | Cria usuário (e-mail, senha, nome); sempre `202`. Se o e-mail já existe, envia aviso ao dono em vez de criar |
| `POST /auth/verify-email` | `{ token }` → `200`; token de uso único, 24 h |
| `POST /auth/verify-email/resend` | `{ email }` → sempre `202` |
| `POST /auth/login` | `{ email, password }` → `200 { mfaRequired }`; se MFA ativo, sessão parcial (10 min) que só acessa `/account` e `/auth/mfa/verify` |
| `POST /auth/mfa/verify` | `{ code }` ou `{ recoveryCode }` (exatamente um); também usado para step-up |
| `POST /auth/logout` | Encerra a sessão atual |
| `POST /auth/password/forgot` | Sempre `202`, exista ou não o e-mail; token de 1 h |
| `POST /auth/password/reset` | `{ token, newPassword }`; encerra todas as sessões |
| `GET /account` | Perfil, MFA, organizações (`[{ slug, name, role, roleName }]`) |
| `POST /account/mfa/setup` → `POST /account/mfa/enable` | Gera segredo TOTP; ativa com código e devolve 10 códigos de recuperação uma única vez |
| `POST /account/mfa/recovery-codes` | Step-up; gera novos códigos e invalida os anteriores |
| `DELETE /account/mfa` | Step-up; desativa o MFA |
| `GET /account/sessions`, `DELETE /account/sessions/{id}` | Sessões ativas e revogação |
| `POST /account/invitations/accept` | `{ token }` → `{ organization: { slug, tradeName } }`; só o e-mail convidado (RBAC R6); e-mail diferente, expirado ou usado → `422 TOKEN_INVALID` (ADR-0020) |
| `POST /orgs` | Cria organização (PF/PJ): `{ type, legalName, tradeName, document, slug, contactEmail, contactPhone?, acceptDpa: true, dpaVersion }`; quem cria vira Proprietário; `422` com `SLUG_TAKEN` ou `ORGANIZATION_EXISTS`; 5 por dia por pessoa |

Sessão: cookie `__Host-sid`, `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, 12 h deslizantes, máximo 7 dias
(credenciamento: 18 h fixas, RBAC §8.4). O banco guarda só o SHA-256 do token; o login sempre cria uma sessão nova
(contra fixação de sessão).

Links de e-mail levam o token no fragmento (`/verificar-email#token=…`, `/redefinir-senha#token=…`), que não chega a
logs de servidor nem ao cabeçalho `Referer`; a página lê o token, tira-o da barra de endereço e o envia no corpo.

**CSRF**: cookie `__Host-csrf` legível pelo JS + cabeçalho `X-CSRF-Token` com o mesmo valor em todo método que altera
estado (double submit, vinculado à sessão por HMAC). Além disso, o servidor recusa `Origin` fora da lista permitida;
sem `Origin`, exige `Sec-Fetch-Site: same-origin`. O token muda a cada login. O cliente gerado (`@crm/api-client`)
renova o token e repete a requisição uma vez em `CSRF_FAILED`, e chama `onStepUpRequired` em `STEP_UP_REQUIRED`
antes de repetir (ADR-0019).

### 3.2. Atleta

| Método e rota | Descrição |
|---|---|
| `POST /me/auth/code` | `{ email }` → sempre `202`; envia código de 6 dígitos, válido por 10 min, 5 tentativas |
| `POST /me/auth/verify` | `{ email, code }` → sessão de atleta |
| `POST /me/auth/logout` | |

Cookie separado (`__Host-asid`), sessão de 30 dias. Uma sessão de atleta nunca é aceita nas superfícies de
organização e vice-versa.

## 4. Superfície pública

Sem autenticação, com cache (ADR-0025). Nada aqui expõe dado pessoal de terceiros nem número exato de vagas. `POST`
usa o token CSRF anônimo (`GET /auth/csrf`) e tem limite de 60 por minuto por IP (pedido: 10 por minuto por IP;
complemento de equipe: 20). Respostas de pedido são `Cache-Control: no-store`.

| Método e rota | Descrição | Cache |
|---|---|---|
| `GET /public/events/{slug}` | Página do evento: dados públicos, divisões, preço do lote vigente, situação das inscrições (PRD §5.2.1), documentos vigentes | 30 s + `stale-while-revalidate` |
| `GET /public/events/{slug}/availability` | Situação e "poucas vagas" por divisão (faixas: `AVAILABLE`, `FEW_LEFT` < 10%, `SOLD_OUT`, `UNAVAILABLE` sem lote vigente; não expõe números exatos) | 5 s |
| `GET /public/events/{slug}/form` | Campos do formulário por divisão, com rótulo, tipo, obrigatoriedade, finalidade e classe do dado | 60 s |
| `GET /public/documents/{documentVersionId}` | Conteúdo de uma versão de documento (para exibir antes do aceite) | imutável |
| `POST /public/events/{slug}/eligibility` | Fatos do participante → divisões e categorias com `eligible`, `reasons`, `available` (SPORTS-ENGINE §6.1) | não |
| `POST /public/events/{slug}/quote` | Itens (`divisionId`, `categoryId` de inscrição opcional) + cupom → preço calculado no servidor, sem reservar. Fora de `OPEN`: `422 REGISTRATION_CLOSED`; cupom recusado: `422 COUPON_INVALID` com o motivo em `errors[0].code` (`INACTIVE`, `NOT_STARTED`, `EXPIRED`, `EXHAUSTED`, `MIN_ORDER`, `NOT_APPLICABLE`); o limite por pessoa é conferido no pedido | não |
| `POST /public/events/{slug}/orders` | Cria pedido e reserva vagas (§4.1) | não |
| `GET /public/orders/{publicToken}` | Situação do pedido, inscrições, `checkinToken` das inscrições confirmadas e instruções de pagamento; 120 por minuto por IP | não |
| `POST /public/orders/{publicToken}/registrations/{code}/members` | Complemento de equipe até o prazo (§4.1.1) | não |
| `POST /public/orders/{publicToken}/payments` | Inicia pagamento (§4.2) | não |
| `POST /public/orders/{publicToken}/cancel` | Desiste do pedido antes do pagamento; libera vagas | não |
| `POST /public/privacy-requests` | Solicitação de titular sem login (verificação por e-mail antes de entrar na fila) | não |

### 4.1. Criar pedido

`POST /api/v1/public/events/corrida-da-cidade-2027/orders` · `Idempotency-Key` obrigatório

```json
{
  "buyer": {
    "fullName": "Maria Souza", "email": "maria@example.com", "phone": "+5511999990000",
    "birthDate": "1984-03-02", "sportSex": "F", "document": { "type": "CPF", "number": "12345678909" }
  },
  "items": [
    {
      "divisionId": "0193…10k",
      "categoryId": null,
      "participants": [
        {
          "ref": "self",
          "answers": { "shirtSize": "M" }
        }
      ]
    },
    {
      "divisionId": "0193…5k",
      "participants": [
        {
          "ref": "p2",
          "person": {
            "fullName": "Lucas Souza", "birthDate": "2012-08-20", "sportSex": "M",
            "document": { "type": "CPF", "number": "98765432100" }
          },
          "guardian": { "ref": "self", "relationship": "MAE" },
          "answers": { "shirtSize": "PP" }
        }
      ]
    }
  ],
  "couponCode": "AMIGOS10",
  "consents": [
    { "documentVersionId": "0193…regulamento", "participantRef": "self", "grantedByRef": "self" },
    { "documentVersionId": "0193…termo", "participantRef": "self", "grantedByRef": "self" },
    { "documentVersionId": "0193…autorizacao-menor", "participantRef": "p2", "grantedByRef": "self" }
  ],
  "marketingOptIn": false,
  "paymentMethodHint": "PIX",
  "challengeToken": null
}
```

Campos além do exemplo: `people[]` (`{ ref, person }`) para responsáveis que não se inscrevem; em divisão de equipe,
o item leva `teamName` e cada participante `role` (`CAPTAIN` — exatamente um —, `ATHLETE` ou `STAFF` com `staffRole`).
`ref` é local ao pedido; `self` é o comprador. Documento é CPF ou passaporte para todos.

Processamento, em **uma** transação (DATABASE §5–6; ordem detalhada no ADR-0027):

1. Evento `PUBLISHED` e inscrições `OPEN`; senão `422 REGISTRATION_CLOSED`. Evento já lotado → `409 SOLD_OUT` sem
   esperar trava.
2. Valida pessoas (`400 VALIDATION_FAILED`: documento repetido, `ref` desconhecida, comprador menor), responsáveis
   (menor de 18 exige `guardian` maior; `422 BUSINESS_RULE`), campos contra o formulário da divisão, papéis da equipe e
   aceites: cada pessoa inscrita aceita cada documento vigente, adulto por si e menor pelo responsável; menor de 12 exige
   a autorização para menores (sem ela publicada → `MINOR_AUTHORIZATION_MISSING`). Versão antiga → `DOCUMENT_OUTDATED`.
3. Resolve participantes (§4.3), calcula fatos e avalia elegibilidade da versão vigente da divisão e da categoria.
   Falha → `422 NOT_ELIGIBLE` com `errors[].reasons`. Sem `categoryId`, a categoria de inscrição é a primeira elegível.
4. Reserva a linha do evento; checa duplicidade (PRD RF39) → `409 DUPLICATE_REGISTRATION` sem revelar dados da
   inscrição existente.
5. Reserva divisão e categoria em ordem determinística, escolhe o lote vigente e o reserva; falta → `409 SOLD_OUT`
   (rollback total). Aplica cupom (limite por pessoa: `PER_PERSON_LIMIT`) e taxa; o preço enviado pelo cliente não
   existe no contrato.
6. Cria pedido `OPEN`, inscrições `PENDING`, reservas com expiração por `paymentMethodHint`, aceites (e o opt-in de
   marketing como aceite do comprador), histórico e o e-mail "pedido recebido".

Pico de acesso sem conexão livre: `503 SERVICE_UNAVAILABLE` com `Retry-After`; nada foi gravado e o cliente repete com
a mesma `Idempotency-Key`.

Resposta `201`:

```json
{
  "data": {
    "orderId": "0193…",
    "publicToken": "q5J0…(base64url 128 bits)",
    "status": "OPEN",
    "expiresAt": "2027-03-10T13:30:00Z",
    "total": { "amount": 16200, "currency": "BRL" },
    "items": [
      { "registrationCode": "CDC27-004821", "division": "10 km", "participant": "Maria S.",
        "unitPrice": { "amount": 10000, "currency": "BRL" },
        "discount": { "amount": 1000, "currency": "BRL" },
        "total": { "amount": 9000, "currency": "BRL" } },
      { "registrationCode": "CDC27-004822", "division": "5 km", "participant": "Lucas S.",
        "unitPrice": { "amount": 8000, "currency": "BRL" },
        "discount": { "amount": 800, "currency": "BRL" },
        "total": { "amount": 7200, "currency": "BRL" } }
    ]
  }
}
```

Pedido de valor total zero (gratuito, cortesia por cupom de 100%) é confirmado na mesma transação: status `PAID`,
inscrições `CONFIRMED`, sem etapa de pagamento, e o e-mail leva o QR de credenciamento de cada inscrição.

#### 4.1.1. Complemento de equipe

`POST /api/v1/public/orders/{publicToken}/registrations/{code}/members` com `{ participants, people?, consents }` (mesmo
formato do pedido; `self` é o comprador original). Só para inscrição de equipe `PENDING` ou `CONFIRMED`, até
`membersDeadline` da divisão (ou o fim das inscrições) → senão `422 BUSINESS_RULE` com `errors[0].code = MEMBERS_DEADLINE_PASSED`. Não aceita novo capitão
nem passar do tamanho máximo; pessoa já na equipe → `409`; já inscrita em outra equipe da divisão → `409
DUPLICATE_REGISTRATION`. Regra de equipe ainda não atendida mantém a marca `TEAM_INVALID`. Responde `200` com o pedido.

### 4.2. Iniciar pagamento

`POST /api/v1/public/orders/{publicToken}/payments` · `Idempotency-Key` obrigatório

```json
{ "method": "PIX" }
```

```json
{ "method": "CREDIT_CARD", "cardToken": "tok_…", "installments": 1 }
```

- `cardToken` é gerado **no navegador** pelo SDK do gateway; número e CVV nunca passam pela API (PRD RF42).
- Pedido não `OPEN` ou expirado → `409 INVALID_STATE_TRANSITION`.
- Resposta `201` com `{ paymentId, status: "PENDING", pix: { copyPaste, qrCodePngBase64, expiresAt } }` ou, para
  cartão, `{ status: "PENDING" | "FAILED", nextAction: { type: "REDIRECT_3DS", url } | null }`.
- A resposta **nunca** diz `APPROVED` por conta própria: a confirmação vem do webhook (PRD RF43). O cliente consulta
  `GET /public/orders/{publicToken}` a cada 3 s por até 2 min, e depois a cada 15 s.

### 4.3. Participante no fluxo público

**[Decisão]** Os dados enviados num pedido público **não sobrescrevem** um participante já existente. Qualquer pessoa
que saiba o CPF de outra poderia, caso contrário, trocar o e-mail ou o telefone cadastrados dela na organização.

| Situação | O que acontece |
|---|---|
| Documento novo na organização | Cria `participant` com os dados enviados |
| Documento já existe | Vincula a inscrição ao participante existente; os dados enviados ficam em `registration_holders.submitted_data` e, se diferentes, a inscrição recebe a marca `DATA_DIVERGENCE` para o atendimento revisar |
| Atleta logado no portal e participante já vinculado à conta dele | Pode atualizar o próprio cadastro (e o dos menores sob sua responsabilidade) |

Os fatos de elegibilidade usam os dados **enviados** (é o que o atleta declarou nesta inscrição) e ficam em
`registrations.facts_snapshot`.

## 5. Superfície da organização

Todas as rotas abaixo têm o prefixo `/api/v1/orgs/{orgSlug}`. A coluna **Permissão** refere-se ao catálogo do RBAC;
`IK` = `Idempotency-Key` obrigatório; `IM` = `If-Match` obrigatório.

### 5.1. Organização, equipe e auditoria

| Método e rota | Permissão | Notas |
|---|---|---|
| `GET /me` | — (membership ativa) | Papel, permissões efetivas, escopo de eventos, estado do MFA (RBAC §9.4) |
| `GET /` · `PATCH /` | `organization.read` · `organization.update` | Documento só mascarado; `ETag` no GET, `IM` no PATCH |
| `PUT /payout-account` | `organization.update_payout_account` | MFA; retém repasses 48 h (RBAC §7) |
| `GET /members` | `members.read` | |
| `POST /members/invitations` | `members.invite` | `{ email, roleId, allEvents, eventIds[] }`; RBAC R2, R3, R8; convite de 7 dias; reenviar troca o token; `ALREADY_MEMBER`, `ESCALATION`, `ROLE_NOT_EVENT_SCOPABLE`, `EVENT_NOT_FOUND` |
| `PATCH /members/{membershipId}` | `members.update_role` | MFA; `{ roleId?, allEvents?, eventIds? }`; R1–R4, R8 (`SELF_CHANGE`, `LAST_OWNER`) |
| `DELETE /members/{membershipId}` | `members.revoke` | MFA; `204`; também cancela convite; o acesso cai na requisição seguinte (R7, ADR-0022) |
| `GET /roles` · `POST /roles` · `PATCH /roles/{id}` · `DELETE /roles/{id}` | `members.read` · `roles.manage` | `IM` no PATCH e DELETE; Proprietário e papéis padrão não são excluídos (`ROLE_LOCKED`); papel em uso não é excluído (`ROLE_IN_USE`); R3 vale para as permissões |
| `POST /roles/{id}/reset` | `roles.manage` | `IM`; papel padrão volta às permissões de `default-roles.ts` |
| `GET /permissions` | `members.read` | Catálogo com escopo e sensibilidade |
| `GET /audit-logs` | `audit.read` | Filtros: `actorId`, `action`, `entityType`, `entityId`, período |

### 5.2. Eventos e estrutura esportiva

| Método e rota | Permissão | Notas |
|---|---|---|
| `GET /catalog/sports` (fora de `/orgs`) | autenticado | Modalidades e modelos de estrutura, com divisões e número de categorias |
| `GET /events` | `events.read` | Filtrado pelo escopo de eventos da membership |
| `POST /events` | `events.create` | Opcional `templateKey` para aplicar modelo (SPORTS-ENGINE §9); `422 SLUG_TAKEN`, `TEMPLATE_SPORT_MISMATCH` |
| `POST /events/{eventId}/duplicate` | `events.create` | `IK`; PRD RF13 |
| `GET /events/{eventId}` · `PATCH /events/{eventId}` | `events.read` · `events.update` | `IM`; mudança de data/local de evento publicado dispara RF15 |
| `GET /events/{eventId}/publication-check` | `events.read` | `{ ready, missing[] }`: o que falta para publicar |
| `POST /events/{eventId}/publish` | `events.publish` | `IM`; valida RF14 (divisão com lote ativo, regulamento, termo e aviso de privacidade, fim das inscrições no futuro); `422` lista o que falta em `errors` |
| `POST /events/{eventId}/pause` · `/resume` | `events.publish` | `IM`; só evento publicado; a situação (`NOT_OPEN`, `OPEN`, `SOLD_OUT`, `PAUSED`, `CLOSED`) é calculada a cada leitura |
| `POST /events/{eventId}/cancel/preview` | `events.cancel` | Prévia de reembolsos em massa |
| `POST /events/{eventId}/cancel` | `events.cancel` | MFA, `IK`; `previewId` obrigatório; segunda aprovação conforme RBAC §7 |
| `GET/POST /events/{eventId}/divisions` · `GET/PATCH/DELETE …/divisions/{id}` | `events.read` · `events.update` | `IM`; editar divisão com inscrições cria nova versão (ADR-0024); `DELETE` arquiva e recusa com inscrições (`DIVISION_IN_USE`) |
| `POST …/divisions/{id}/categories` · `PATCH/DELETE …/categories/{id}` | `events.update` | `IM`; idem; as categorias vêm junto da divisão no `GET`; grupo não muda depois de usado (`CATEGORY_IN_USE`) |
| `POST …/divisions/{id}/categories/generate` | `events.update` | Geradores (`ageBands`) → prévia; `commit: true` no corpo grava |
| `GET /events/{eventId}/structure/check` | `events.read` | Verificações de SPORTS-ENGINE §5.3 |
| `POST /events/{eventId}/structure/test-profile` | `events.read` | "Testar perfil" (PRD RF22) |
| `POST /events/{eventId}/reclassify/preview` · `/reclassify` | `registrations.reclassify` | `IK`; SPORTS-ENGINE §6.2 |
| `GET/POST /events/{eventId}/form-fields` · `PATCH/DELETE …/{id}` | `events.read` · `events.update` | `IM`; chave e tipo imutáveis; saúde nunca em regras; `DELETE` recusa campo usado em regra (`FIELD_IN_USE`) |
| `GET/POST /events/{eventId}/documents` · `POST …/{id}/versions` | `events.read` · `events.update` | Texto em Markdown (upload de PDF depois); SHA-256 do conteúdo em `contentHash`; versão nova não altera a anterior (o banco recusa) nem os aceites; um documento por tipo, salvo `OTHER` (`DOCUMENT_EXISTS`); texto igual ao atual → `DOCUMENT_UNCHANGED` |

Toda gravação de divisão, categoria ou campo passa pelas verificações de estrutura na mesma transação: problema que
bloqueia (sobreposição, campo de saúde ou não liberado em regra, tipos incompatíveis) desfaz a gravação e volta como
`422 BUSINESS_RULE` com um item em `errors` por problema (`path: "structure"`, `code` do problema). Estrutura de
evento encerrado, cancelado ou arquivado é só leitura (`EVENT_LOCKED`).

### 5.3. Preços

| Método e rota | Permissão | Notas |
|---|---|---|
| `GET/POST …/divisions/{id}/batches` · `PATCH/DELETE …/batches/{id}` | `events.read` · `pricing.manage` | `IM`; lote vigente = primeiro ativo, pela ordem, no período e com saldo; nome único na divisão (`NAME_TAKEN`); lote com vendas ou reservas não é excluído, só desativado (`BATCH_IN_USE`); a resposta traz `sold`, `reserved` e `current` |
| `GET/POST /events/{eventId}/coupons` · `PATCH …/coupons/{id}` | `events.read` · `coupons.manage` | `IM`; código em maiúsculas e único por evento (`CODE_TAKEN`); código e tipo não mudam; `maxUses` não fica abaixo do já usado |
| `GET /events/{eventId}/coupons/{id}/usage` | `coupons.manage` | Inscrições que usaram o cupom (projeção `basic`); chega com os pedidos (S5) |

Preço do item = preço próprio da categoria de inscrição (`priceOverride`, se houver) ou do lote vigente − desconto do
cupom + taxa de serviço repassada. Desconto arredonda para baixo e taxa para cima, por item; item gratuito não paga taxa;
o total nunca é negativo. Lotes, cupons e documentos são auditados com o valor antes e depois (PRD RF28).

### 5.4. Inscrições e participantes

| Método e rota | Permissão | Notas |
|---|---|---|
| `GET /events/{eventId}/registrations` | `registrations.read` | Cursor (`meta.nextCursor`), `limit`; filtros: `status`, `divisionId`, `q` (nome, equipe, código ou CPF **completo** — busca por hash, nunca parcial); projeções conforme RBAC §5: contato com `read_contact`, documento completo com `read_document` (senão mascarado), valores com `orders.read`; nunca respostas sensíveis ou de saúde. Demais filtros chegam com o check-in (S7) |
| `GET /registrations/{registrationId}` | `registrations.read` | Evento resolvido pelo recurso |
| `GET /registrations/by-code/{code}` | `registrations.read` | |
| `POST /events/{eventId}/registrations` | `registrations.create_manual` | `IK`; `paymentMode: NONE \| MANUAL \| LINK` (gera pedido e link de pagamento) |
| `POST /events/{eventId}/registrations/imports` | `registrations.create_manual` | Upload CSV/XLSX → `202 { importId }` |
| `GET /imports/{importId}` · `POST /imports/{importId}/commit` | `registrations.create_manual` | Relatório linha a linha; `commit` com `IK` efetiva só as linhas válidas |
| `POST /registrations/{id}/change-category` | `registrations.change_category` | `IK`; `{ divisionId, categoryId, settlement: CHARGE \| CREDIT \| WAIVE }` |
| `POST /registrations/{id}/transfer` | `registrations.transfer` | `IK`; novo titular recebe link para completar dados e aceitar documentos |
| `POST /registrations/{id}/cancel` | `registrations.cancel` | `IK`; `{ reason, refund: { mode: NONE \| POLICY \| AMOUNT, amount? } }` — reembolso vira solicitação (`refunds.request`) |
| `PATCH /registrations/{id}/team` | `registrations.change_category` | Membros e comissão técnica; reavalia regras (SPORTS-ENGINE §8) |
| `GET /registrations/{id}/history` | `registrations.read` | Status, categorias, check-ins, alterações |
| `GET /participants` | `registrations.read` | Somente os alcançados pelo escopo de eventos |
| `GET /participants/{id}` | `registrations.read` | Ficha completa só com `allEvents` (RBAC §3.3) |
| `GET /participants/{id}/sensitive` | `participants.read_sensitive` / `read_health` | Projeções `sensitive` e `health` sob demanda; cada chamada é auditada |
| `PATCH /participants/{id}` | `participants.update` | `IM`; DTO restrito (RBAC §5) |
| `GET /participants/{id}/documents/{docId}/download` | `participants.read_health` | MFA; devolve URL assinada de 5 min, nunca o arquivo pela API |
| `POST /events/{eventId}/registrations/export` | `participants.export` | MFA; `{ columns[], status[], divisionId? }` → CSV (`;`, UTF-8 com BOM, fórmulas neutralizadas) na resposta, `X-Row-Count`; coluna fora das projeções do usuário → `403` com `COLUMN_NOT_ALLOWED`; nunca saúde; auditado com colunas, filtros e linhas (ADR-0027) |
| `POST /events/{eventId}/exports/participants` · `GET /exports/{exportId}` | `participants.export` · dono | **Planejado** para quando houver armazenamento de arquivos: `202 { exportId }`, URL assinada de 24 h |

### 5.5. Financeiro

| Método e rota | Permissão | Notas |
|---|---|---|
| `GET /events/{eventId}/finance/summary` | `finance.read_event` | Números do PRD RF48, com origem de cada um (DATABASE §7) |
| `GET /finance/summary` | `finance.read_org` | Consolidado por período e por evento |
| `GET /finance/ledger` | `finance.read_org` | Lançamentos, filtros por conta, evento, origem |
| `POST /finance/exports` | `finance.export` | MFA, `IK` |
| `GET /events/{eventId}/orders` · `GET /orders/{orderId}` | `orders.read` | Pedido com pagamentos e reembolsos |
| `POST /orders/{orderId}/payment-link` | `orders.read` + `registrations.create_manual` | Reenvia link de pagamento de pedido `OPEN` |
| `GET /refunds` | `orders.read` | Filtro por status (fila de aprovação) |
| `POST /refunds` | `refunds.request` | `IK`; `{ orderItemId, amount, reason }`; valida teto (PRD §7.5) |
| `POST /refunds/{refundId}/approve` · `/reject` | `refunds.approve` | MFA, `IK`; quatro olhos conforme RBAC §7 |
| `GET/POST /payouts` | `payouts.manage` | `IK` no POST |

### 5.6. Operação do evento

| Método e rota | Permissão | Notas |
|---|---|---|
| `POST /events/{eventId}/checkins` | `checkin.perform` | `IK`; §5.6.1 |
| `GET /events/{eventId}/checkins/search?q=` | `checkin.perform` | Por código ou nome; projeção `checkin`; até 20 resultados |
| `DELETE /checkins/{checkinId}` | `checkin.undo` | `{ reason }` |
| `GET /events/{eventId}/checkins/stats` | `checkin.perform` | Presentes por divisão |
| `POST /events/{eventId}/bibs/assign` | `bibs.manage` | `IK`; faixas por divisão, automático ou planilha |

#### 5.6.1. Check-in

```json
{ "checkinToken": "Hc3…", "participantId": null, "deviceId": "tablet-portao-2", "checkedInAt": "2027-05-16T06:12:31-03:00" }
```

Sempre `200` com um resultado que a tela mostra em cor e som; só erros de autenticação ou formato fogem disso:

| `result` | Significado |
|---|---|
| `OK` | Credenciado agora |
| `ALREADY_CHECKED_IN` | Já credenciado; traz quando e por quem |
| `NOT_CONFIRMED` | Inscrição não está `CONFIRMED` (traz o status) |
| `WRONG_EVENT` | Token válido de outro evento **da mesma organização** |
| `UNKNOWN` | Token inexistente, ou de outra organização (indistinguíveis) |
| `TEAM_MEMBER_REQUIRED` | Inscrição de equipe: escolha o membro (`members[]` na resposta) |

Resposta inclui a projeção `checkin` do participante (nome, divisão, categoria, peito, camisa). `checkedInAt` enviado
pelo dispositivo é aceito até 24 h no passado, preparando a sincronização offline (Fase 4).

### 5.7. Comunicação, atendimento e privacidade

| Método e rota | Permissão | Notas |
|---|---|---|
| `POST /events/{eventId}/announcements` | `communications.send_operational` | `IK`; envia aos inscritos confirmados por divisão; prévia de destinatários |
| `GET /notifications` | `communications.send_operational` | Status de entrega |
| `GET/POST /support/tickets` · `PATCH …/{id}` | `support.manage` | |
| `GET /privacy-requests` · `PATCH …/{id}` | `privacy_requests.manage` | MFA para concluir eliminação |
| `POST /privacy-requests/{id}/export` | `privacy_requests.manage` | Gera o pacote de dados do titular (portabilidade) |

## 6. Superfície do atleta

Prefixo `/api/v1/me`. Acesso por titularidade (RBAC §8.3); recursos alheios → `404`.

| Método e rota | Descrição |
|---|---|
| `GET /registrations` | Inscrições de todas as organizações vinculadas à conta, com evento, status, divisão |
| `GET /registrations/{id}` | Detalhe, QR (`checkinToken` como imagem), comprovante |
| `GET /registrations/{id}/receipt.pdf` | Comprovante |
| `POST /registrations/{id}/cancel` | Dentro da política do evento; devolve prévia do reembolso antes de confirmar (`?confirm=true`) |
| `POST /registrations/{id}/transfer` | `{ newHolderEmail }` → convite ao novo titular |
| `POST /registrations/{id}/change-category` | Se o evento permitir; pode gerar cobrança da diferença |
| `PATCH /registrations/{id}/team` | Capitão: membros da equipe |
| `GET /orders` · `GET /orders/{id}` | Pedidos que ele comprou |
| `GET /profiles` | Participantes vinculados (ele e menores sob responsabilidade), por organização |
| `PATCH /profiles/{participantId}` | Atualiza o próprio cadastro ou de menor sob sua responsabilidade |
| `POST /claims` | `{ document }` → vincula participantes de inscrições antigas com o mesmo documento após confirmação por e-mail cadastrado na inscrição |
| `GET/POST /privacy-requests` | Direitos LGPD |

## 7. Superfície da plataforma

Prefixo `/api/v1/platform`. Permissões de plataforma (RBAC §8.2), MFA em todas.

| Método e rota | Permissão |
|---|---|
| `GET /organizations` · `GET /organizations/{id}` | `platform.organizations.verify` |
| `POST /organizations/{id}/verify` · `/suspend` · `/reactivate` | `platform.organizations.verify` / `.suspend` |
| `PUT /organizations/{id}/fees` | `platform.fees.manage` |
| `POST /organizations/{id}/support-sessions` | `platform.support_session.start` — `{ justification, minutes ≤ 60 }` |
| `GET /integrations/provider-events?status=FAILED` · `POST …/{id}/reprocess` | `platform.integrations.read` |
| `GET /health/payments` | `platform.integrations.read` — pagamentos aprovados sem inscrição confirmada há > 5 min (deve ser zero) |

## 8. Webhooks de entrada

`POST /api/v1/webhooks/{provider}`

| Regra | Detalhe |
|---|---|
| Autenticidade | Assinatura HMAC/assimétrica do provedor validada sobre o **corpo bruto**; janela de timestamp de 5 min. Provedor sem assinatura: o evento é tratado como aviso e o estado é buscado na API do provedor. |
| Asaas (ADR-0026) | Sem HMAC: token fixo no cabeçalho `asaas-access-token`, comparado em tempo constante; todo evento é aviso, e o estado é sempre buscado na API do Asaas antes de qualquer transição. Idempotência pelo `id` do evento. |
| Rede | Lista de IPs do provedor quando publicada, como camada adicional, nunca como única. |
| Resposta | `200` em até 2 s depois de gravar em `payment_provider_events`; processamento assíncrono (DATABASE §6.1). Assinatura inválida → `401` sem gravar. |
| Duplicados | `ON CONFLICT DO NOTHING` → `200`. |
| Ordem | O job só aplica transições que avançam a máquina de estados. |
| Corpo | Máximo 256 KB; JSON obrigatório. |

## 9. Webhooks de saída (Fase 5)

Previsto para integrações de organizadores (cronometragem, ERP): assinatura `X-Signature: t=…,v1=HMAC-SHA256`, entrega
pelo menos uma vez, `eventId` para deduplicação, tentativas com backoff por 72 h. Eventos: `registration.confirmed`,
`registration.cancelled`, `registration.transferred`, `checkin.created`. Fora do MVP; o contrato é registrado aqui para
que a modelagem de outbox (DATABASE §6.1) já o comporte.

## 10. Representações principais

Esquemas resumidos; o OpenAPI tem a definição completa.

```ts
type Money = { amount: number; currency: 'BRL' };

type RegistrationView = {
  id: string;
  code: string;
  status: RegistrationStatus;
  origin: RegistrationOrigin;
  event: { id: string; name: string; startsAt: string; timezone: string };
  division: { id: string; name: string; entryType: 'INDIVIDUAL' | 'TEAM' };
  entryCategory: { id: string; name: string; version: number } | null;
  classifications: { group: string; name: string }[];
  bibNumber: string | null;
  team: { name: string; members: HolderView[] } | null;
  holders: HolderView[];
  flags: ('DATA_DIVERGENCE' | 'TEAM_INCOMPLETE' | 'TEAM_INVALID')[];
  checkedIn: boolean;
  confirmedAt: string | null;
  createdAt: string;
  // presentes só com a permissão correspondente (RBAC §5):
  financial?: { orderId: string; total: Money; refunded: Money };
};

type HolderView = {
  participantId: string;
  role: 'ATHLETE' | 'CAPTAIN' | 'STAFF';
  name: string;                 // nome social, se houver
  age: number;                  // na data de referência da divisão
  contact?: { email: string | null; phone: string | null };
  document?: { type: string; number: string };   // mascarado sem participants.read_document
};

type FinanceSummary = {
  period: { from: string; to: string };
  sold: Money; discounts: Money; serviceFees: Money;
  platformFees: Money; gatewayFees: Money;
  refunds: Money; chargebacks: Money;
  receivable: { total: Money; schedule: { date: string; amount: Money }[] };
  received: Money; availableForPayout: Money; paidOut: Money;
  asOf: string;                 // todos os números são do mesmo instante
};
```

## 11. Versionamento e compatibilidade

- Versão na URL (`/v1`). Dentro de uma versão só entram mudanças **compatíveis**: campo novo na resposta, endpoint
  novo, filtro novo, valor novo de enum (clientes devem tolerar, §2.1).
- Mudança incompatível → `/v2` do recurso afetado; o `/v1` continua por no mínimo 6 meses, com cabeçalhos
  `Deprecation` e `Sunset` e aviso no changelog.
- O frontend próprio é atualizado junto com o backend, mas segue as mesmas regras para que integrações externas
  (Fase 5) não quebrem.

## 12. Segurança da API — resumo

Detalhes em `SECURITY-LGPD.md` (próximo documento). Pontos que afetam o contrato:

- CORS: somente as origens do painel, do portal e das páginas públicas; `credentials: true` só para essas.
- Cabeçalhos: `Content-Security-Policy`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`,
  `Referrer-Policy: strict-origin-when-cross-origin`, `Cache-Control: no-store` em tudo que é autenticado.
- Tamanho máximo do corpo: 1 MB (JSON), 20 MB (uploads de importação), 10 MB (documentos do participante).
- Uploads: MIME verificado pelo conteúdo, antimalware antes de liberar o arquivo (`scanStatus`), nome original nunca
  usado como chave de armazenamento.
- Nenhum endpoint aceita URL arbitrária para o servidor buscar (sem SSRF); logotipo e banner são enviados como arquivo.
- IDs internos aparecem nas URLs, mas sozinhos não dão acesso a nada (BOLA verificada em toda rota, RBAC §11).

## 13. OpenAPI e geração de clientes

**[Decisão]** Os contratos são escritos uma vez em **Zod** no pacote `packages/validation` e usados para:

1. validar requisições no NestJS (via `nestjs-zod`), com `strict()` para recusar campos desconhecidos;
2. gerar o OpenAPI 3.1 servido em `/api/v1/openapi.json` (Swagger UI apenas fora de produção);
3. gerar o cliente tipado `packages/api-client` usado pelo frontend com TanStack Query;
4. validar formulários no frontend (React Hook Form + `zodResolver`).

Isso substitui DTOs em `class-validator` citados no documento de arquitetura: uma única fonte evita que frontend e
backend aceitem formatos diferentes. O motor de modalidades já depende de Zod (SPORTS-ENGINE §5).

O CI falha se o OpenAPI gerado mudar de forma incompatível sem mudança de versão (comparação com `oasdiff`).

## 14. Testes de contrato

| Teste | Cobertura |
|---|---|
| Esquema | Toda resposta dos testes de integração é validada contra o OpenAPI gerado |
| Erros | Cada `code` da tabela §2.3 tem ao menos um teste que o produz |
| Idempotência | Repetição concorrente de criar pedido, pagamento, reembolso e check-in produz um único efeito |
| `If-Match` | Duas edições concorrentes de um lote: a segunda recebe `412` |
| Público | Nenhuma resposta da superfície pública contém e-mail, telefone, documento ou data de nascimento de outra pessoa (varredura automática por padrões) |
| Webhook | Assinatura inválida, duplicado, fora de ordem, aprovado após expiração (PRD §8, itens 6 e 7) |
| Superfícies | Sessão de atleta em rota de organização → `401`; sessão de equipe em `/me` → `401` |
