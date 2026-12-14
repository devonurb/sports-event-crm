# ADR-0003: Zod como fonte única dos contratos

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** API-SPECIFICATION §13

## Contexto

O documento de arquitetura citava DTOs em `class-validator`. Isso obrigaria a manter outra definição para o frontend e para o OpenAPI.

## Decisão

Contratos são escritos uma vez em Zod (`packages/validation`). A partir deles: validação no NestJS (`nestjs-zod`), OpenAPI 3.1, cliente tipado (`packages/api-client`, gerado com `openapi-typescript`) e validação de formulários.

## Consequências

Frontend e backend não aceitam formatos diferentes. O CI falha se o OpenAPI ou o cliente gerado ficarem desatualizados. O motor de modalidades reaproveita o mesmo Zod (ADR-0007).
