# ADR-0001: Organização ativa na rota

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** API-SPECIFICATION §1; RBAC §9.1

## Contexto

O documento de arquitetura não definia como a API sabe em qual organização (tenant) a requisição atua. As opções eram cabeçalho, corpo ou rota.

## Decisão

A organização ativa faz parte da rota: `/api/v1/orgs/{orgSlug}/...`. A membership do usuário nessa organização é validada no servidor em toda requisição.

## Consequências

A rota aparece nos logs e em links compartilhados entre membros da equipe. O cliente não tem um campo de tenant que possa esquecer ou forjar. Trocar de organização no painel é trocar de URL.
