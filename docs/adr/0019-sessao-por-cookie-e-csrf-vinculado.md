# ADR-0019: Sessão opaca em cookie e CSRF vinculado à sessão

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** API §3.1; `apps/api/src/modules/identity/session.service.ts`, `csrf.service.ts`; `packages/api-client`

## Contexto

O painel é uma SPA no mesmo domínio da API. Tokens em `localStorage` ficam expostos a XSS; JWT sem estado não permite
revogação imediata nem lista de sessões.

## Decisão

- Sessão opaca: token aleatório de 256 bits no cookie `__Host-sid` (`HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`);
  o banco guarda só o SHA-256. 12 h deslizantes, máximo 7 dias; sessão parcial (senha certa, MFA pendente) dura 10 min
  e só acessa `/account` e `/auth/mfa/verify`. Login sempre cria uma sessão nova e revoga a anterior do navegador.
- CSRF: token `nonce.HMAC(CSRF_SECRET, sessionId|anon . nonce)` no cookie `__Host-csrf` (legível pelo JS) e repetido em
  `X-CSRF-Token`; a checagem de `Origin` (ou `Sec-Fetch-Site: same-origin`) é independente. O token muda no login.
- Toda rota declara acesso (`@Public`, `@Authenticated`, `@StepUp`, `@RequirePermission`); rota sem declaração é
  recusada com `403` e registrada como erro.
- O cliente HTTP renova o CSRF e repete uma vez em `CSRF_FAILED`, e abre o diálogo de step-up em `STEP_UP_REQUIRED`
  antes de repetir a ação.

## Consequências

Cada requisição autenticada consulta a sessão no banco (uma leitura indexada; a escrita de `last_seen_at` é no máximo
uma por minuto). Revogar é imediato. Clientes fora do navegador (apps móveis) vão precisar de outra superfície.
