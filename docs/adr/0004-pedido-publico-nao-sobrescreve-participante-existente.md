# ADR-0004: Pedido público não sobrescreve participante existente

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** API-SPECIFICATION §4.3

## Contexto

Na inscrição pública, qualquer pessoa pode informar o CPF de outra.

## Decisão

Se o documento já existe na organização, a inscrição é vinculada ao participante existente. Os dados enviados ficam em `registration_holders.submitted_data`. Se divergirem, a inscrição recebe a marca `DATA_DIVERGENCE` para revisão. Só o próprio atleta logado no portal atualiza o cadastro.

## Consequências

Ninguém troca o e-mail ou telefone de outra pessoa sabendo só o CPF dela. O atendimento passa a ter uma fila de divergências para revisar.
