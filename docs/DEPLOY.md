# Deploy do piloto (S5-11)

Produção: <https://sports-event-crm.vercel.app>. Um único projeto Vercel ligado ao repositório: cada push em `main`
gera um deploy de produção.

## Peças

| Peça | Onde | Observação |
| --- | --- | --- |
| Web (Vite) | Vercel, estático (`apps/web/dist`) | Fallback de SPA para `index.html`; `/assets/*` com cache imutável |
| API (Nest) | Função `api/index.mjs`, região `gru1` | `/api/*` reescrito para a função; app inicializada uma vez por instância |
| Jobs do worker | Mesma função | Após cada requisição que grava (`waitUntil`) e no cron `/api/v1/internal/jobs` |
| Banco | Neon, PG16, `aws-sa-east-1` | Projeto `sports-event-crm`, banco `crm` |
| Redis | Upstash (Marketplace da Vercel) | `REDIS_URL` injetada pela integração |
| E-mail | Resend via SMTP | **Pendente**: sem `SMTP_URL` os e-mails esperam na outbox; a expiração roda normalmente |

A API compila para CommonJS e os pacotes `@crm/*` são ESM; o carregador de funções da Vercel não aceita `require()` de
ESM, então o build gera `apps/api/dist-serverless/serverless.cjs` com esbuild (`scripts/bundle-serverless.mjs`).

## Papéis do banco

Criados por SQL (papéis criados pela API do Neon entram em `neon_superuser`, que tem BYPASSRLS):

- `crm_migrator`: LOGIN, NOBYPASSRLS, CREATEROLE; dono das tabelas; usado só por `prisma migrate deploy` no build
  (`DATABASE_URL`, conexão direta).
- `crm_app` ∈ `app_user`: a API (`APP_DATABASE_URL`, pooler, `pgbouncer=true`).
- `crm_worker` ∈ `app_worker`: os jobs (`WORKER_DATABASE_URL`, pooler).
- O dono do projeto Neon (`crm_owner`) tem BYPASSRLS: não usar na aplicação.

Verificado após o primeiro deploy: 8 migrações aplicadas, 40 tabelas com RLS FORCE, nenhum papel da aplicação com
BYPASSRLS ou superusuário.

## Variáveis (Vercel, ambiente Production)

Sensíveis (não legíveis depois de gravadas): `DATABASE_URL`, `APP_DATABASE_URL`, `WORKER_DATABASE_URL`,
`ENCRYPTION_KEYS`, `DOCUMENT_HASH_KEYS`, `CSRF_SECRET`, `CRON_SECRET`. Simples: `NODE_ENV`, `PASSWORD_BREACH_CHECK`,
`WEB_BASE_URL`, `CORS_ORIGINS`, `LOG_LEVEL`.

`ENCRYPTION_KEYS` e `DOCUMENT_HASH_KEYS` foram geradas aleatoriamente e só existem na Vercel. Perdê-las torna ilegíveis
os dados cifrados e as buscas por CPF: antes de dados reais, guardar uma cópia num cofre fora da Vercel.

Faltam: `SMTP_URL`
(`smtps://resend:<API_KEY>@smtp.resend.com:465`) e `MAIL_FROM` (endereço de domínio verificado no Resend).

## Limites do plano Hobby

- Uso não comercial: migrar para Pro antes de vender inscrições (S6).
- Cron no máximo diário: a expiração de reservas e os e-mails rodam também depois de cada escrita, então o cron diário
  é só uma rede de segurança. No Pro, trocar para `* * * * *`.
- Backups: o plano gratuito do Neon tem restauração limitada; definir backups e alertas (SECURITY-LGPD §12.5) antes de
  dados reais.
