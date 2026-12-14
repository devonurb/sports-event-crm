# ADR-0009: Escopo `ORGANIZATION` ou `EVENT` por permissão

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** RBAC §2

## Contexto

Memberships podem ser restritas a alguns eventos. Algumas permissões, como gerenciar membros ou repasses, não fazem sentido por evento.

## Decisão

Toda permissão do catálogo declara `scope`. Uma membership restrita a eventos só recebe papéis cujas permissões são todas `EVENT`; caso contrário, a API responde `422 ROLE_NOT_EVENT_SCOPABLE`.

## Consequências

Não existe combinação ambígua do tipo "gerencia membros, mas só no evento X".
