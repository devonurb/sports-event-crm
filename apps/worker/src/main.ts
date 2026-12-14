import { pino } from 'pino';
import { loadWorkerConfig } from './config.js';
import { Lifecycle } from './lifecycle.js';

/**
 * Processo de jobs assíncronos (ARCHITECTURE: worker separado da API).
 * S0: só o esqueleto. Filas BullMQ, outbox e conexão com o banco (papel crm_worker) entram no S3.
 */
async function main(): Promise<void> {
  const config = loadWorkerConfig(process.env);
  const logger = pino({ level: config.logLevel, base: { service: 'worker' } });
  const lifecycle = new Lifecycle(logger, config.shutdownTimeoutMs);

  // Mantém o processo vivo até haver consumidores reais de fila.
  const keepAlive = setInterval(() => undefined, 60_000);
  lifecycle.onStop('keep-alive', async () => clearInterval(keepAlive));

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    process.once(signal, () => {
      void lifecycle.stop(signal).then((code) => process.exit(code));
    });
  }

  logger.info({ env: config.nodeEnv }, 'worker: pronto');
}

main().catch((err: unknown) => {
  // Falha de configuração antes do logger existir: mensagem já não contém valores.
  process.stderr.write(
    `worker: falha ao iniciar: ${err instanceof Error ? err.message : 'erro desconhecido'}\n`,
  );
  process.exit(1);
});
