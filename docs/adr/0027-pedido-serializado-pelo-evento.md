# ADR-0027: Pedido público serializado pela linha do evento, com regras de inscrição fechadas no S5

- **Situação:** Aceita
- **Data:** 2026-12-22
- **Referência:** API §4.1, §4.3, §5.4; DATABASE §5; migração `20261222000000_orders`; `apps/api/src/modules/orders`

## Contexto

DATABASE §5.2 mandava reservar "na ordem `scope`, `scope_id`" e conferir duplicidade antes da reserva. Com dois
pedidos simultâneos da mesma pessoa, os dois passam pela checagem de duplicidade antes de qualquer um gravar a
inscrição: a duplicidade só é segura se for conferida depois de um ponto que serialize os pedidos do evento. Além
disso, várias regras do fluxo público estavam em aberto nos documentos (quem aceita por quem, responsável de quem não se
inscreve, equipe incompleta, exportação sem armazenamento de arquivos).

## Decisão

**Ordem da transação do pedido**

1. Leitura simples da linha `EVENT` do inventário: evento lotado → `409 SOLD_OUT` sem esperar trava (atalho sob carga).
2. Validações sem trava: pessoas, responsáveis, estrutura, respostas, elegibilidade, aceites; gravação de participantes
   (sem sobrescrever, ADR-0004).
3. Reserva da linha `EVENT` (sempre existe; `capacity` nula = ilimitado). A partir daqui os pedidos do evento são
   serializados.
4. Duplicidade (inscrição ativa da mesma pessoa na mesma divisão) → `409 DUPLICATE_REGISTRATION`.
5. Reservas de `DIVISION` e `CATEGORY` ordenadas; escolha do lote com leitura nova; reserva do `BATCH`.
6. Preço, cupom (contador atômico e limite por pessoa), pedido, inscrições, aceites, reservas.

A ordem global de travamento é `EVENT → DIVISION → CATEGORY → BATCH`, depois `scope_id`; a função de expiração
`crm_expire_orders` (`SKIP LOCKED`) usa a mesma ordem. O complemento de equipe trava a linha `EVENT` com
`SELECT … FOR UPDATE` antes da sua checagem de duplicidade.

**Sobrecarga:** sem conexão livre para abrir a transação no prazo (`P2028`), a API responde `503 SERVICE_UNAVAILABLE`
com `Retry-After: 2`; nada foi gravado. O cliente da web repete com a mesma `Idempotency-Key` até 4 vezes. Medido no
S5-10: 2.000 pedidos simultâneos para 100 vagas → exatamente 100 reservas; cerca de metade dos clientes passou por um
503 e repetiu uma vez; nenhum 500.

**Regras de inscrição**

- Duplicidade é sempre bloqueada na mesma divisão. Evento que aceita a mesma pessoa em "absoluto" e "categoria" modela
  as duas como divisões.
- Documento é obrigatório para todos: CPF ou passaporte (chave do passaporte = número + nascimento). Comprador e
  comissão técnica têm 18 anos ou mais.
- Aceites: cada pessoa inscrita aceita cada documento vigente; adulto aceita por si (o comprador declara por ele),
  menor de 18 pelo responsável. Menor de 12 exige a autorização para menores; sem ela publicada, o pedido é recusado
  (`MINOR_AUTHORIZATION_MISSING`). Base legal: consentimento para a autorização de menores, contrato para os demais.
- Responsável que não se inscreve entra em `people[]`.
- Equipe ocupa uma vaga e tem exatamente um capitão. Regra de equipe não atendida antes do prazo de complemento
  (`membersDeadline`, ou o fim das inscrições) vira a marca `TEAM_INVALID`; depois do prazo, `422 NOT_ELIGIBLE`. O
  complemento é feito pelo link do pedido (`POST /public/orders/{token}/registrations/{code}/members`).
- Campos `FILE` ficam fora do S5 (não há armazenamento de arquivos no fluxo).
- Classificação automática: primeira categoria elegível de cada grupo (`assignedBy = SYSTEM`).

**Exportação (S5-08):** o CSV é gerado e devolvido na própria resposta do `POST …/registrations/export`, com uma linha
em `data_exports` (`READY`, expiração imediata) e auditoria de colunas, filtros e linhas. Sem arquivo guardado até
existir o cliente de armazenamento; aí volta o desenho de API §5.4 (`202 { exportId }` + URL assinada de 24 h).

## Consequências

Pedidos do mesmo evento não correm em paralelo depois do passo 3. A transação é curta (dezenas de ms), o que cobre o
RNF05 (500 pedidos/min); acima disso, a saída prevista em DATABASE §5.2 (fila por evento no Redis) continua valendo.
Pedidos de eventos diferentes não se afetam. O preço é a ausência de vendas paralelas no mesmo evento, que não era um
requisito.
