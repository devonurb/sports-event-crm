# ADR-0022: Cache de permissões pela versão da membership

- **Situação:** Aceita
- **Data:** 2026-12-19
- **Referência:** RBAC §9.3; `apps/api/src/common/access/membership-resolver.ts`

## Contexto

Toda rota de organização precisa do papel, das permissões e do escopo de eventos de quem chama. Ler papel, permissões e
eventos do banco em toda requisição custa três consultas; um cache por tempo atrasaria revogações.

## Decisão

- Em toda requisição, uma consulta indexada lê a membership ATIVA pelo slug da organização (com `permissions_version`).
  Não membro, membro revogado ou organização inexistente: `404`. Revogar vale na requisição seguinte.
- Papel, permissões e eventos ficam no Redis em `crm:perm:{membershipId}:{permissionsVersion}` por 10 minutos. Toda
  mudança que afeta o acesso (troca de papel ou escopo, edição ou restauração de papel, revogação) incrementa
  `permissions_version` das memberships afetadas na mesma transação; a chave antiga deixa de ser lida e expira sozinha.
- Redis fora do ar: lê do banco (falha aberta só para o cache; a decisão continua vindo do banco).
- MFA e step-up não entram no cache: vêm da sessão a cada requisição.

## Consequências

Nenhuma invalidação explícita de cache é necessária, e não há janela em que permissão revogada ainda vale. O custo fixo é
uma consulta por requisição. Sessões são da pessoa, não da organização: revogar alguém não encerra as sessões dela, só
o acesso àquela organização (RBAC R7 cumprido pela checagem por requisição).
