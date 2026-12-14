const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface WorkerConfig {
  nodeEnv: 'development' | 'test' | 'production';
  logLevel: LogLevel;
  shutdownTimeoutMs: number;
}

/**
 * Lê a configuração do worker. No S0 o worker ainda não consome filas (BullMQ entra no S3);
 * aqui só existe o esqueleto de processo: logger, configuração validada e desligamento gracioso.
 * Mensagens de erro citam apenas nomes de variáveis, nunca valores.
 */
export function loadWorkerConfig(env: NodeJS.ProcessEnv): WorkerConfig {
  const nodeEnv = env.NODE_ENV ?? 'development';
  if (nodeEnv !== 'development' && nodeEnv !== 'test' && nodeEnv !== 'production') {
    throw new Error('Variável de ambiente inválida: NODE_ENV');
  }
  const logLevel = env.LOG_LEVEL ?? 'info';
  if (!(LOG_LEVELS as readonly string[]).includes(logLevel)) {
    throw new Error('Variável de ambiente inválida: LOG_LEVEL');
  }
  const shutdownTimeoutMs = Number(env.SHUTDOWN_TIMEOUT_MS ?? '25000');
  if (!Number.isInteger(shutdownTimeoutMs) || shutdownTimeoutMs <= 0) {
    throw new Error('Variável de ambiente inválida: SHUTDOWN_TIMEOUT_MS');
  }
  return { nodeEnv, logLevel: logLevel as LogLevel, shutdownTimeoutMs };
}
