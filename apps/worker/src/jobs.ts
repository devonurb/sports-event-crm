import { pino, type Logger } from 'pino';
import type pg from 'pg';
import { loadWorkerConfig } from './config.js';
import { createPool } from './db.js';
import { SmtpMailer } from './email/mailer.js';
import { OutboxDispatcher } from './outbox/dispatcher.js';
import { ReservationExpiry } from './reservations/expiry.js';

interface Jobs {
  logger: Logger;
  pool: pg.Pool;
  /** Ausente enquanto o SMTP não está configurado: os e-mails esperam na outbox. */
  dispatcher?: OutboxDispatcher;
  expiry: ReservationExpiry;
}

let jobs: Jobs | undefined;
let lastExpiry = 0;

function init(): Jobs {
  if (jobs) return jobs;
  const logger = pino({ level: process.env.LOG_LEVEL ?? 'info', base: { service: 'worker' } });
  let config: ReturnType<typeof loadWorkerConfig> | undefined;
  try {
    config = loadWorkerConfig(process.env);
  } catch (err) {
    // A mensagem cita só o nome da variável. A expiração de reservas precisa apenas do banco e segue rodando.
    logger.warn({ err: err instanceof Error ? err.message : 'erro' }, 'jobs: e-mails desativados');
  }
  const databaseUrl = config?.databaseUrl ?? process.env.WORKER_DATABASE_URL;
  if (!databaseUrl?.startsWith('postgresql://')) {
    throw new Error('Variável de ambiente inválida: WORKER_DATABASE_URL');
  }
  // Uma conexão por instância serverless: os jobs rodam um de cada vez.
  const pool = createPool(databaseUrl, 1);
  pool.on('error', (err) => logger.error({ err: err.message }, 'jobs: erro em conexão ociosa do banco'));
  const dispatcher = config
    ? new OutboxDispatcher(pool, new SmtpMailer(config.smtpUrl, config.mailFrom), logger, {
        keyring: config.keyring,
        webBaseUrl: config.webBaseUrl,
        maxAttempts: config.maxAttempts,
      })
    : undefined;
  jobs = { logger, pool, dispatcher, expiry: new ReservationExpiry(pool, logger) };
  return jobs;
}

let running: Promise<void> = Promise.resolve();

/**
 * Jobs do worker sob demanda, para hospedagem sem processo contínuo (Vercel, S5-11): a API chama depois de cada
 * requisição que grava (e-mails saem em segundos) e o cron chama periodicamente. Execuções na mesma instância entram
 * em fila; entre instâncias, `SKIP LOCKED` evita trabalho duplicado. A expiração roda no máximo a cada 30 s por
 * instância, salvo `force`.
 */
export function runJobs(opts: { force?: boolean } = {}): Promise<void> {
  running = running.then(async () => {
    let current: Jobs;
    try {
      current = init();
    } catch (err) {
      process.stderr.write(`jobs: falha ao iniciar: ${err instanceof Error ? err.message : 'erro'}\n`);
      return;
    }
    const { logger, dispatcher, expiry } = current;
    try {
      if (opts.force || Date.now() - lastExpiry >= 30_000) {
        lastExpiry = Date.now();
        await expiry.runOnce();
      }
      while (dispatcher && (await dispatcher.runOnce(20)) === 20) {
        // fila cheia: continua até esvaziar
      }
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : 'erro' }, 'jobs: falha');
    }
  });
  return running;
}
