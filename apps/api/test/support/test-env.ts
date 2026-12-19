import { randomBytes } from 'node:crypto';

/** Variáveis obrigatórias com valores de teste (gerados por execução; nunca valores reais). */
export function applyTestEnv(): void {
  process.env.APP_DATABASE_URL ??= 'postgresql://unit:unit@127.0.0.1:1/unit';
  process.env.REDIS_URL ??= 'redis://127.0.0.1:6379/15';
  process.env.ENCRYPTION_KEYS ??= `1:${randomBytes(32).toString('base64')}`;
  process.env.DOCUMENT_HASH_KEYS ??= `1:${randomBytes(32).toString('base64')}`;
  process.env.CSRF_SECRET ??= randomBytes(32).toString('base64url');
  process.env.PASSWORD_BREACH_CHECK ??= 'off';
  process.env.CORS_ORIGINS ??= 'http://localhost:5173';
}

export const TEST_ORIGIN = 'http://localhost:5173';
