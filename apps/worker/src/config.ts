import { parseKeyring, type Keyring } from '@crm/crypto';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface WorkerConfig {
  nodeEnv: 'development' | 'test' | 'production';
  logLevel: LogLevel;
  shutdownTimeoutMs: number;
  /** Papel crm_worker (membro de app_worker), sujeito à RLS; a política outbox_dispatch libera a outbox. */
  databaseUrl: string;
  /** smtp://host:porta (Mailpit em desenvolvimento) ou smtps:// com credenciais do provedor. */
  smtpUrl: string;
  mailFrom: string;
  /** Origem do painel, para os links dos e-mails. */
  webBaseUrl: string;
  keyring: Keyring;
  pollIntervalMs: number;
  /** Intervalo do job de expiração de reservas (DATABASE §5.3: 30 s). */
  expiryIntervalMs: number;
  maxAttempts: number;
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name];
  if (!value) throw new Error(`Variável de ambiente ausente: ${name}`);
  return value;
}

function positiveInt(env: NodeJS.ProcessEnv, name: string, fallback: number): number {
  const value = Number(env[name] ?? String(fallback));
  if (!Number.isInteger(value) || value <= 0) throw new Error(`Variável de ambiente inválida: ${name}`);
  return value;
}

/**
 * Configuração validada na subida. Mensagens de erro citam apenas nomes de variáveis, nunca valores.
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
  const databaseUrl = required(env, 'WORKER_DATABASE_URL');
  if (!databaseUrl.startsWith('postgresql://'))
    throw new Error('Variável de ambiente inválida: WORKER_DATABASE_URL');
  const smtpUrl = required(env, 'SMTP_URL');
  if (!/^smtps?:\/\//.test(smtpUrl)) throw new Error('Variável de ambiente inválida: SMTP_URL');
  const webBaseUrl = required(env, 'WEB_BASE_URL').replace(/\/+$/, '');
  if (!/^https?:\/\//.test(webBaseUrl)) throw new Error('Variável de ambiente inválida: WEB_BASE_URL');
  if (nodeEnv === 'production' && !webBaseUrl.startsWith('https://')) {
    throw new Error('Variável de ambiente inválida: WEB_BASE_URL (produção exige https)');
  }
  let keyring: Keyring;
  try {
    keyring = parseKeyring(required(env, 'ENCRYPTION_KEYS'));
  } catch {
    throw new Error('Variável de ambiente inválida: ENCRYPTION_KEYS');
  }
  return {
    nodeEnv,
    logLevel: logLevel as LogLevel,
    shutdownTimeoutMs: positiveInt(env, 'SHUTDOWN_TIMEOUT_MS', 25_000),
    databaseUrl,
    smtpUrl,
    mailFrom: env.MAIL_FROM ?? 'Sports Event CRM <nao-responda@localhost>',
    webBaseUrl,
    keyring,
    pollIntervalMs: positiveInt(env, 'OUTBOX_POLL_INTERVAL_MS', 2_000),
    expiryIntervalMs: positiveInt(env, 'RESERVATION_EXPIRY_INTERVAL_MS', 30_000),
    maxAttempts: positiveInt(env, 'OUTBOX_MAX_ATTEMPTS', 8),
  };
}
