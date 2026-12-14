# ADR-0015: Contexto de RLS por transação

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** DATABASE §8; migração `20261214000100_roles_and_rls`

## Contexto

O isolamento entre organizações depende de Row-Level Security no PostgreSQL. Com pool de conexões, um contexto que vaze de uma requisição para outra expõe dados de outro tenant.

## Decisão

`TenantDb.run` abre uma transação e chama `set_config('app.organization_id', $1, true)` (e `app.user_id`), com escopo local à transação. As funções `crm_current_org()` e `crm_current_user()` usam `NULLIF(current_setting(..., true), '')::uuid`: depois que um GUC foi definido uma vez na sessão, `current_setting` devolve `''` em vez de `NULL`. Todas as tabelas com `organization_id` têm RLS habilitada e **forçada**, e o papel da aplicação não tem `BYPASSRLS`.

A auditoria de plataforma (`organization_id` nulo) só pode ser gravada sem organização ativa, e a aplicação não tem política de leitura para ela. Por isso essas gravações usam INSERT sem RETURNING (`createMany` no Prisma): com RETURNING, o PostgreSQL exige que a linha passe também numa política de SELECT.

## Consequências

Sem contexto, nenhuma linha aparece (falha fechada). Testes de integração cobrem visibilidade, escrita entre organizações, ausência de vazamento com `connection_limit=1` e um teste de cobertura que falha se uma tabela com `organization_id` não tiver RLS forçada.
