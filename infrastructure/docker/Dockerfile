# syntax=docker/dockerfile:1
# Imagens de produção da API, do worker e do web, a partir da raiz do repositório:
#   docker build -f infrastructure/docker/Dockerfile --target api .
# Bases fixadas por digest (SECURITY-LGPD §12.3); o Renovate atualiza.

ARG NODE_IMAGE=node:22-bookworm-slim@sha256:bb1bfa8eeb0ecbb463fc52f1b689d147b73f53cc57ab6cf0d22eb27504e27070

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=true TURBO_TELEMETRY_DISABLED=1
# O Prisma precisa do OpenSSL para escolher o motor de consulta.
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && corepack enable

FROM base AS build
WORKDIR /repo
COPY . .
RUN pnpm install --frozen-lockfile
RUN pnpm turbo run build
# Pacotes autocontidos só com dependências de produção (workspace copiado, sem symlinks).
RUN pnpm --filter @crm/api deploy --prod --legacy /out/api \
 && (cd /out/api && ./node_modules/.bin/prisma generate) \
 && pnpm --filter @crm/worker deploy --prod --legacy /out/worker

FROM ${NODE_IMAGE} AS node-runtime
RUN apt-get update \
 && apt-get install -y --no-install-recommends openssl ca-certificates tini \
 && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production
WORKDIR /app
ENTRYPOINT ["/usr/bin/tini", "--"]

# Arquivos ficam com dono root; o processo roda como `node` e não consegue alterá-los.
FROM node-runtime AS api
COPY --from=build /out/api ./
USER node
EXPOSE 3000
CMD ["node", "dist/main.js"]

FROM node-runtime AS worker
COPY --from=build /out/worker ./
USER node
CMD ["node", "dist/main.js"]

FROM nginxinc/nginx-unprivileged:1.28-alpine@sha256:7377697a821c131a924a7105fafbe7414db4e9fcc77a6f08f776f33f141ec3f8 AS web
COPY infrastructure/docker/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
