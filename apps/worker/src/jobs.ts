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
  dispatcher: OutboxDispatcher;
  expiry: ReservationExpiry;
}

let jobs: Jobs | undefined;
let lastExpiry = 0;

function init(): Jobs {
  if (jobs) return jobs;
  const config = loadWorkerConfig(process.env);
  const logger = pino({ level: config.logLevel, base: { service: 'worker' } });
  // Uma conexão por instância serverless: os jobs rodam um de cada vez.
  const pool = createPool(config.databaseUrl, 1);
  pool.on('error', (err) => logger.error({ err: err.message }, 'jobs: erro em conexão ociosa do banco'));
  const mailer = new SmtpMailer(config.smtpUrl, config.mailFrom);
  const dispatcher = new OutboxDispatcher(pool, mailer, logger, {
    keyring: config.keyring,
    webBaseUrl: config.webBaseUrl,
    maxAttempts: config.maxAttempts,
  });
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
    const { logger, dispatcher, expiry } = init();
    try {
      if (opts.force || Date.now() - lastExpiry >= 30_000) {
        lastExpiry = Date.now();
        await expiry.runOnce();
      }
      while ((await dispatcher.runOnce(20)) === 20) {
        // fila cheia: continua até esvaziar
      }
    } catch (err) {
      logger.error({ err: err instanceof Error ? err.message : 'erro' }, 'jobs: falha');
    }
  });
  return running;
}
