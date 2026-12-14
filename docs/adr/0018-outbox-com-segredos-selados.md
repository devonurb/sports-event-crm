# ADR-0018: Outbox de e-mail com segredos selados e worker com papel próprio

- **Situação:** Aceita
- **Data:** 2026-12-14
- **Referência:** DATABASE §6.1; `apps/api/src/common/notifications/outbox.service.ts`; `apps/worker/src/outbox/dispatcher.ts`

## Contexto

E-mails transacionais precisam sair só se a transação que os gerou confirmar, e alguns carregam um segredo (o token do
link de verificação ou de redefinição de senha). O banco não deve guardar esse segredo em claro, nem nos backups.

## Decisão

- A API grava a notificação na mesma transação da regra de negócio. Dados não secretos ficam em `payload.data`; o
  segredo fica em `payload.sealed`, cifrado com AES-256-GCM pelo keyring da plataforma (`ENCRYPTION_KEYS`, versões de
  chave para rotação) e AAD `notifications.payload:<id>` (o texto cifrado não pode ser movido para outra linha).
- O worker usa o papel `crm_worker` (`app_worker`) e a política `outbox_dispatch`; pega mensagens com
  `FOR UPDATE SKIP LOCKED`, uma transação por mensagem, e apaga `sealed` ao terminar.
- Entrega **pelo menos uma vez**. Falha temporária: nova tentativa com espera exponencial; falha definitiva ou excesso de
  tentativas: `FAILED`. Só a classe do erro vai ao banco.
- Links levam o token no fragmento (`#token=`), que não aparece em logs nem no `Referer`.

## Consequências

Um vazamento do banco sem as chaves não expõe tokens pendentes. Perder `ENCRYPTION_KEYS` torna os e-mails pendentes
impossíveis de enviar (falham como permanentes) e o segredo TOTP ilegível; as chaves precisam de backup separado. Um
e-mail pode chegar em duplicidade se o worker cair entre o envio e o commit.
