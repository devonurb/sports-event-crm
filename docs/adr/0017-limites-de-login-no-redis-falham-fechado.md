# ADR-0017: Limites de login no Redis falham fechado; verificação de senha vazada falha aberta

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** API §2.8; SECURITY-LGPD §7.2; `apps/api/src/modules/identity/login-throttle.ts`, `breach-checker.ts`

## Contexto

Os limites de tentativas de login e de código MFA vivem no Redis (contadores com expiração). A verificação de senha
vazada consulta o serviço Have I Been Pwned. As duas dependências podem ficar indisponíveis, e o comportamento nessa
hora é uma decisão de segurança.

## Decisão

- **Redis fora → `503 SERVICE_UNAVAILABLE` (falha fechada)** em login, verificação MFA, cadastro e recuperação. Aceitar
  logins sem contador abriria a porta para força bruta justamente quando o monitoramento está degradado.
- Contadores: falhas por HMAC(e-mail) + IP (5 em 15 min) e por conta (a cada 10 falhas em 1 h, bloqueio de
  60 · 4^(n−1) s, até 1 h). Login bem-sucedido zera o contador por e-mail + IP; redefinir a senha zera o da conta.
  A chave usa HMAC com `CSRF_SECRET`, para o e-mail não aparecer em claro no Redis.
- **HIBP fora → a senha é aceita (falha aberta)**, com registro em log. A consulta usa k-anonimato (só os 5 primeiros
  caracteres do SHA-1 saem) e `Add-Padding`. Bloquear cadastros por indisponibilidade de terceiro seria pior que aceitar
  uma senha que a política de comprimento já filtra. `PASSWORD_BREACH_CHECK=off` só é aceito fora de produção.

## Consequências

Uma queda do Redis impede login (o health check deve alertar). O bloqueio por conta permite que um atacante trave
temporariamente a conta de alguém; o teto de 1 h limita o dano, e a redefinição de senha destrava.
