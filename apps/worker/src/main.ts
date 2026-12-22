import { pino } from 'pino';
import { loadWorkerConfig } from './config.js';
import { createPool } from './db.js';
import { SmtpMailer } from './email/mailer.js';
import { Lifecycle } from './lifecycle.js';
import { OutboxDispatcher } from './outbox/dispatcher.js';
import { ReservationExpiry } from './reservations/expiry.js';

/**
 * Processo de jobs assíncronos (ARCHITECTURE: worker separado da API).
 * Despacha a outbox de e-mails (S1) e expira reservas vencidas a cada 30 s (S5-06).
 */
async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  const logger = pino({ level: config.logLevel, base: { service: 'worker' } });
  const lifecycle = new Lifecycle(logger, config.shutdownTimeoutMs);

  const pool = createPool(config.databaseUrl);
  pool.on('error', (err) => logger.error({ err: err.message }, 'worker: erro em conexão ociosa do banco'));
  const mailer = new SmtpMailer(config.smtpUrl, config.mailFrom);
  const dispatcher = new OutboxDispatcher(pool, mailer, logger, {
    keyring: config.keyring,
    webBaseUrl: config.webBaseUrl,
    maxAttempts: config.maxAttempts,
  });

  const expiry = new ReservationExpiry(pool, logger);
  let expiryTimer: NodeJS.Timeout | undefined;
  let expiryRun: Promise<void> = Promise.resolve();
  const expireTick = () => {
    expiryRun = (async () => {
      try {
        await expiry.runOnce();
      } catch (err) {
        logger.error(
          { err: err instanceof Error ? err.message : 'erro' },
          'worker: falha na expiração de reservas',
        );
      }
      if (running) expiryTimer = setTimeout(expireTick, config.expiryIntervalMs);
    })();
  };

  let running = true;
  let current: Promise<void> = Promise.resolve();
  let timer: NodeJS.Timeout | undefined;

  const tick = () => {
    current = (async () => {
      let handled = 0;
      try {
        handled = await dispatcher.runOnce();
      } catch (err) {
        logger.error(
          { err: err instanceof Error ? err.message : 'erro' },
          'worker: falha no ciclo da outbox',
        );
      }
      // Com fila cheia, continua sem esperar; vazia, aguarda o intervalo.
      if (running) timer = setTimeout(tick, handled > 0 ? 0 : config.pollIntervalMs);
    })();
  };

  lifecycle.onStop('banco', () => pool.end());
  lifecycle.onStop('smtp', async () => mailer.close());
  lifecycle.onStop('expiração', async () => {
    running = false;
    clearTimeout(expiryTimer);
    await expiryRun;
  });
  lifecycle.onStop('outbox', async () => {
    running = false;
    clearTimeout(timer);
    await current;
  });

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      void lifecycle.stop(signal).then((code) => process.exit(code));
    });
  }

  tick();
  expireTick();
  logger.info({ env: config.nodeEnv }, 'worker: pronto');
}

main().catch((err: unknown) => {
  // Falha de configuração antes do logger existir: mensagem já não contém valores.
  process.stderr.write(
    `worker: falha ao iniciar: ${err instanceof Error ? err.message : 'erro desconhecido'}\n`,
  );
  process.exit(1);
});
