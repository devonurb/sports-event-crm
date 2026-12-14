# ADR-0016: Testes de integração em banco temporário

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** apps/api/test/int/global-setup.ts

## Contexto

Testes de integração precisam de um banco limpo com todas as migrações. Comandos que apagam o banco inteiro (`prisma migrate reset`) são destrutivos e não devem rodar contra um banco que alguém possa estar usando.

## Decisão

O `globalSetup` cria um banco novo `crm_it_<aleatório>` com o papel `crm_migrator`, aplica as migrações com `prisma migrate deploy`, passa as URLs aos testes e, ao final, apaga **somente esse banco**. Os testes rodam com o papel `crm_app`, sujeito à RLS, como em produção.

## Consequências

Rodar os testes nunca destrói dados de desenvolvimento, e execuções paralelas (CI, máquinas diferentes) não colidem. As migrações reais são testadas a cada execução.
