# ADR-0010: Dado de saúde só com o Proprietário por padrão

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** RBAC §4.1; SECURITY-LGPD

## Contexto

O documento de arquitetura não definia quem lê dados de saúde dos participantes.

## Decisão

`participants.read_health` fica só no papel Proprietário. A organização concede explicitamente a quem precisa, por exemplo a um papel "Equipe médica".

## Consequências

Aplica o princípio de necessidade da LGPD a dado sensível. Telas de inscrição não mostram saúde por padrão.
