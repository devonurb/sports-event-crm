# ADR-0008: Ledger de custódia e obrigações

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** DATABASE §7; migração `20261214000200_invariants`

## Contexto

Um primeiro rascunho do ledger misturava fatos comerciais (preço, desconto) com movimentação de dinheiro, e os lançamentos não fechavam em zero.

## Decisão

O ledger, de partidas dobradas, registra só dinheiro sob custódia e obrigações, do ponto de vista da plataforma. As contas são `gateway_receivable`, `gateway_settled`, `platform_fee`, `organizer_payable` e `chargeback_loss`. Fatos comerciais ficam imutáveis em `order_items` e `payments`.

## Consequências

Cada transação soma zero. Isso é garantido por um trigger de restrição diferido no banco, e o ledger é somente-inserção (REVOKE de UPDATE/DELETE). A conciliação com o gateway é direta.
