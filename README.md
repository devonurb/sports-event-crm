# Sports Event CRM

**Gestão completa de inscrições e operações esportivas.** SaaS B2B2C multi-organizador (multi-tenant) para
organizadores, produtoras, assessorias, federações e clubes.

> Produto independente do app DOMINI (corrida gamificada). Ponto de contato futuro entre os dois: PRD do DOMINI §27.1
> (parcerias com eventos de corrida de rua), via API pública — nenhuma dependência de código.

## Estado

Marco **M1 (fundação)** atingido com os sprints S0 a S2: identidade e sessão (verificação de e-mail, cookie de sessão,
CSRF, MFA TOTP com step-up, limites no Redis, auditoria, e-mail por outbox) e organizações com RBAC (cadastro PF/PJ com
documento cifrado por organização e aceite do DPA, papéis padrão e personalizados, convites, isolamento entre
organizações testado em todas as rotas). S3 entregue: eventos criados a partir de modelos (corrida de rua, jiu-jitsu),
motor de regras de elegibilidade com verificação da estrutura, versões imutáveis e "testar perfil". S4 entregue: lotes,
inventário, cupons, documentos versionados, publicação com validação, pausa e página pública em `/e/{slug}` com cache,
vagas em faixas, elegibilidade e cotação (modelos de futsal e triathlon incluídos); gateway: Asaas (ADR-0026). S5
entregue no código: pedido público idempotente com reservas sem overselling (testado com 2.000 tentativas para 100
vagas), menores com responsável, equipes com complemento, pedido gratuito confirmado com QR, expiração de reservas no
worker, e-mails de pedido e confirmação, lista e exportação de inscritos no painel e fluxo de inscrição na web
(`/e/{slug}/inscricao`, `/pedido`). Recebimento decidido (ADR-0028: a plataforma recebe e repassa em D+2 úteis). Deploy
(S5-11) na Vercel + Neon (São Paulo), ver `docs/DEPLOY.md`: falta conectar Redis e e-mail. Próximo: S6 (pagamentos). Os documentos abaixo são a especificação que o código segue.

| Documento | Conteúdo | Status |
|---|---|---|
| [PRD](docs/01-PRODUCT/PRD.md) | Requisitos funcionais (RF) e não funcionais (RNF), escopo do MVP, critérios de aceite | Rascunho v0.1 |
| [Motor de modalidades](docs/02-ARCHITECTURE/SPORTS-ENGINE.md) | Como divisões, categorias, elegibilidade e equipes são configuradas sem código | Rascunho v0.1 |
| [Modelo de dados](docs/03-DATABASE/DATABASE.md) | Entidades, invariantes, multi-tenancy com RLS, estoque de vagas, ledger | Rascunho v0.1 |
| [API](docs/04-API/API-SPECIFICATION.md) | Superfícies, convenções, erros, idempotência, endpoints por domínio com permissão, fluxos de pedido, pagamento, webhook e check-in | Rascunho v0.1 |
| [RBAC](docs/05-SECURITY/RBAC.md) | Catálogo de permissões, papéis padrão, acesso por evento e por campo, MFA, quatro olhos, testes | Rascunho v0.1 |
| [Segurança e LGPD](docs/05-SECURITY/SECURITY-LGPD.md) | Papéis controlador/operador, bases legais, menores, direitos dos titulares, retenção, ameaças, criptografia, incidentes, checklist de lançamento | Rascunho v0.1 |
| [Roadmap de implementação](docs/IMPLEMENTATION-ROADMAP.md) | 11 sprints até o lançamento, marcos, tarefas com critérios de aceite, caminho crítico, riscos, fases pós-MVP | Rascunho v0.1 |
| [`schema.prisma`](apps/api/prisma/schema.prisma) | Tradução executável do modelo de dados (validado com `prisma validate`) | Rascunho v0.1 |

| [ADRs](docs/adr/README.md) | Uma decisão de arquitetura por arquivo, com contexto e consequências | — |
| [Inventário de tratamentos](docs/privacy/processing-activities.yaml) | Dados pessoais por tabela, finalidade, base legal, retenção | Esqueleto (S0) |

## Decisões fechadas

| Tema | Decisão |
|---|---|
| Frontend | React + Vite + TypeScript |
| Backend | Node.js + NestJS + TypeScript, monólito modular |
| Banco | PostgreSQL + Prisma, com Row-Level Security como segunda barreira de isolamento |
| Filas/cache | Redis + BullMQ |
| Arquivos | Object storage privado, URLs assinadas de curta duração |
| Contratos da API | Zod como fonte única → validação no NestJS, OpenAPI 3.1 e cliente tipado |
| Autenticação | Sessão em cookie `HttpOnly`/`Secure`/`SameSite` + CSRF; MFA obrigatório para perfis administrativos |
| Dinheiro | Inteiro em centavos (`BIGINT`), moeda explícita |

As decisões que estes documentos acrescentam ao documento de arquitetura estão marcadas com **[Decisão]** em cada um.

## Desenvolvimento

Requisitos: Node 22.12+, pnpm 10 (`corepack enable`) e Docker.

```bash
pnpm install
docker compose up -d                       # PostgreSQL 16, Redis, S3 local (SeaweedFS), Mailpit
cp apps/api/.env.example apps/api/.env
cp apps/worker/.env.example apps/worker/.env
pnpm build                                 # pacotes compartilhados, API, worker e web
pnpm --filter @crm/api db:migrate          # aplica as migrações no banco `crm`
pnpm dev                                   # API em :3000, web em :5173 (proxy de /api), worker
```

| Comando | O que faz |
|---|---|
| `pnpm test` | Testes unitários de todos os pacotes |
| `pnpm test:int` | Testes de integração (PostgreSQL real, RLS, Redis, outbox); precisa das variáveis abaixo |
| `ORDER_LOAD_TEST=1 pnpm --filter @crm/api test:int` | Inclui o teste de carga do pedido (2.000 tentativas para 100 vagas; ~20 s) |
| `pnpm lint` / `pnpm typecheck` / `pnpm format:check` | Mesmas verificações do CI |
| `pnpm --filter @crm/api openapi && pnpm --filter @crm/api-client generate` | Regenera o OpenAPI e o cliente tipado após mudar um contrato (depois de `pnpm build`) |

Testes de integração com o `docker compose`:

```bash
DATABASE_URL=postgresql://crm_migrator:crm_migrator_dev@localhost:5432/postgres \
APP_DATABASE_URL=postgresql://crm_app:crm_app_dev@localhost:5432/postgres \
WORKER_DATABASE_URL=postgresql://crm_worker:crm_worker_dev@localhost:5432/postgres \
REDIS_URL=redis://localhost:6379/15 \
pnpm test:int
```

O banco 15 do Redis é usado e limpo pelos testes; não aponte `REDIS_URL` para um Redis com dados.

Os testes de integração criam um banco temporário próprio (`crm_it_…`), aplicam as migrações e o apagam ao final.
Não tocam no banco `crm` de desenvolvimento (ADR-0016).

Serviços locais: Mailpit em http://localhost:8025 (todos os e-mails de desenvolvimento, inclusive os links de
verificação e de nova senha), S3 em http://localhost:8333 (credenciais de desenvolvimento em
`infrastructure/docker/seaweedfs/s3.json`), Swagger UI da API em http://localhost:3000/api/v1/docs.

### Estrutura

```
apps/api        NestJS: módulos de domínio, Prisma (schema, migrações, RLS), testes unitários e de integração
apps/web        React + Vite + TanStack Query
apps/worker     Envio de e-mail pelo outbox; jobs assíncronos (filas BullMQ a partir do S3)
packages/       crypto (keyring AES-GCM, tokens, TOTP), validation (Zod), shared-types (UUID v7, Money, códigos de erro), api-client (gerado),
                sport-engine (regras, idade, verificações), sport-configurations (modelos), design-system
infrastructure/ Dockerfile das imagens de produção, papéis do banco para dev e CI, configuração do S3 local
docs/           Especificação, ADRs, inventário de privacidade
```
