# ADR-0006: Divisão, categoria de inscrição e categoria de classificação

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** SPORTS-ENGINE §2

## Contexto

Sistemas de inscrição costumam misturar o que se vende, onde o atleta compete e como ele é ranqueado. Isso não serve para todos os esportes.

## Decisão

O motor separa três conceitos. A **divisão** é o que se compra: consome vaga e tem lotes. A **categoria de inscrição** (`ENTRY`) é escolhida pelo atleta entre as elegíveis e pode ter capacidade própria. A **categoria de classificação** (`CLASSIFICATION`) é calculada pelo sistema.

## Consequências

Corrida, jiu-jitsu, beach tennis e triatlo cabem no mesmo modelo. O preço fica na divisão e pode ser sobrescrito pela categoria de inscrição.
