# Sports Event CRM

**Gestão completa de inscrições e operações esportivas.** SaaS B2B2C multi-organizador (multi-tenant) para
organizadores, produtoras, assessorias, federações e clubes.

> Produto independente do app DOMINI (corrida gamificada). Ponto de contato futuro entre os dois: PRD do DOMINI §27.1
> (parcerias com eventos de corrida de rua), via API pública — nenhuma dependência de código.

## Estado

Fase 0 — especificação. Nenhum código de aplicação ainda. Os documentos abaixo são a fundação e devem ser
aprovados antes da Fase 1 (fundação técnica).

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

Pacote de especificação completo. Próximo passo: revisão dos documentos e início do sprint S0 do roadmap.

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
