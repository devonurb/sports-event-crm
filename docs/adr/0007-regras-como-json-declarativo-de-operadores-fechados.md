# ADR-0007: Regras como JSON declarativo de operadores fechados

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** SPORTS-ENGINE §5

## Contexto

Organizadores precisam de regras de elegibilidade (idade, sexo, faixa, peso...).

## Decisão

Regras são uma árvore JSON com um conjunto fechado de operadores, validada por Zod e compartilhada entre frontend e backend. Não há `eval`, expressões em texto nem código do organizador. O lint bloqueia `eval` e `new Function` no repositório.

## Consequências

Nada é executado arbitrariamente. O motor explica por que recusou, e a interface monta a árvore visualmente. Um operador novo exige mudança de código e revisão.
