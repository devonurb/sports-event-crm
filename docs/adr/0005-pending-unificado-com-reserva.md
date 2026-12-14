# ADR-0005: `PENDING` unificado com reserva

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** PRD §5.5.1

## Contexto

O documento de arquitetura tinha os estados `PENDING` e `RESERVED` separados.

## Decisão

Existe só `PENDING`, que sempre tem uma reserva válida. Quando a reserva vence, a inscrição vira `EXPIRED`.

## Consequências

Não existe inscrição pendente sem vaga garantida, e a máquina de estados fica menor.
