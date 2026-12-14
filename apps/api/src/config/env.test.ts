import { describe, expect, it } from 'vitest';
import { loadEnv } from './env';

describe('loadEnv', () => {
  it('aplica padrões e separa origens de CORS', () => {
    const env = loadEnv({
      APP_DATABASE_URL: 'postgresql://u:p@h/db',
      CORS_ORIGINS: 'https://a.app, https://b.app',
    });
    expect(env.PORT).toBe(3000);
    expect(env.CORS_ORIGINS).toEqual(['https://a.app', 'https://b.app']);
  });

  it('falha sem revelar valores', () => {
    expect(() => loadEnv({ APP_DATABASE_URL: 'mysql://segredo@host/db' })).toThrow(/APP_DATABASE_URL/);
    expect(() => loadEnv({ APP_DATABASE_URL: 'mysql://segredo@host/db' })).not.toThrow(/segredo/);
  });
});
