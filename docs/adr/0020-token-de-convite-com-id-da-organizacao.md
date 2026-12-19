# ADR-0020: Token de convite leva o id da organização

- **Situação:** Aceita
- **Data:** 2026-12-19
- **Referência:** RBAC §4.2 (R6); API §5 (convites); `apps/api/src/modules/organizations/members.service.ts`

## Contexto

O convite fica em `memberships` (status `INVITED`), tabela com RLS por organização. Quem aceita ainda não é membro: não
há contexto de organização para achar o convite pelo hash do token, e uma policy que deixasse buscar convites de qualquer
organização pelo hash abriria a tabela inteira para o papel da aplicação.

## Decisão

- O token é `<id da organização>.<segredo de 256 bits em base64url>`. O id abre o contexto de RLS da organização; o
  banco guarda só o SHA-256 do token inteiro (`invite_token_hash`). Validade de 7 dias, uso único.
- O link do e-mail é `/convite#token=…`: o token vai no fragmento (não chega a logs nem ao `Referer`) e a web o guarda
  na `sessionStorage` da aba enquanto a pessoa entra. O aceite é `POST /account/invitations/accept` com o token no corpo.
- Só aceita a conta cujo e-mail é o convidado (R6). E-mail diferente, token expirado ou já usado respondem igual
  (`TOKEN_INVALID`), sem dizer qual foi o caso.

## Consequências

O id da organização não é segredo (aparece em respostas para membros), então expô-lo no link não amplia o que um
atacante sabe; o segredo continua com 256 bits. Reenviar o convite troca o token e invalida o anterior.
