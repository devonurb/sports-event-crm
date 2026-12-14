# ADR-0002: Envelope de resposta sem `success`

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** API-SPECIFICATION §2.2, §2.3

## Contexto

O exemplo do documento de arquitetura tinha `"success": true` nas respostas.

## Decisão

Respostas de sucesso usam `{ data, meta: { requestId } }`. Erros usam Problem Details (RFC 9457). Não existe campo `success`.

## Consequências

O status HTTP é a única fonte de verdade sobre sucesso, então não pode haver `200` com `success: false`. Clientes tratam erros pelo `code` estável do Problem Details.
