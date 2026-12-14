# ADR-0011: Sem acesso automático ao evento criado

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** RBAC §4.3

## Contexto

Um gerente restrito poderia ganhar acesso a um evento simplesmente criando-o.

## Decisão

Não há acesso automático ao evento criado por memberships restritas. Criar eventos exige membership com `allEvents = true` (regra R8).

## Consequências

Fecha um caminho de autoconcessão de escopo (regra R4).
