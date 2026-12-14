# ADR-0013: Versões das dependências principais

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** package.json (`pnpm.overrides`); renovate.json

## Contexto

Na data do S0 já havia majors mais novas de várias ferramentas (NestJS 12, TypeScript 7, Prisma 7/8, Vitest 5) que não tínhamos verificado com a pilha.

## Decisão

O projeto começa com majors maduras: Node 22, NestJS 11, TypeScript 5.9, Prisma 6.19, Zod 4, Vitest 4.1 (linha mantida V4), Vite 7, React 19, pnpm 10 e Turborepo 2. O Vitest começou na 3.2, mas subiu para a 4.1.12 ainda no S0 por vulnerabilidades críticas no `tinypool`, só corrigidas na 4.1.11+. Majors só sobem com aprovação no painel do Renovate e revisão desta ADR.

Alguns overrides do pnpm forçam versões corrigidas em dependências transitivas de ferramentas: `effect` ≥ 3.22.1, `deepmerge-ts` ≥ 8 (CLI do Prisma) e `glob` ≥ 14.0.6 (CLI do NestJS). Foram verificados com `prisma generate`, `migrate deploy`, `migrate diff`, `nest build` e `nest start`.

## Consequências

A pilha é estável e bem documentada. Fica uma dívida de atualização planejada: reavaliar as majors ao fim do S2 e remover os overrides quando as dependências diretas trouxerem versões corrigidas.
