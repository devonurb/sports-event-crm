import { describe, expect, it } from 'vitest';
import { loadEnv } from './env';

const base = {
  APP_DATABASE_URL: 'postgresql://u:p@h/db',
  REDIS_URL: 'redis://localhost:6379',
  ENCRYPTION_KEYS: '1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  DOCUMENT_HASH_KEYS: '1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
  CSRF_SECRET: 'x'.repeat(32),
};

describe('loadEnv', () => {
  it('aplica padrões e separa origens de CORS', () => {
    const env = loadEnv({
      ...base,
      CORS_ORIGINS: 'https://a.app, https://b.app',
    });
    expect(env.PORT).toBe(3000);
    expect(env.CORS_ORIGINS).toEqual(['https://a.app', 'https://b.app']);
  });

  it('falha sem revelar valores', () => {
    const bad = { ...base, APP_DATABASE_URL: 'mysql://segredo@host/db' };
    expect(() => loadEnv(bad)).toThrow(/APP_DATABASE_URL/);
    expect(() => loadEnv(bad)).not.toThrow(/segredo/);
  });

  it('exige verificação de senha vazada em produção', () => {
    expect(() => loadEnv({ ...base, NODE_ENV: 'production', PASSWORD_BREACH_CHECK: 'off' })).toThrow(
      /PASSWORD_BREACH_CHECK/,
    );
    expect(loadEnv({ ...base, NODE_ENV: 'production' }).PASSWORD_BREACH_CHECK).toBe('hibp');
  });
});
