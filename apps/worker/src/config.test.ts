import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { loadWorkerConfig } from './config.js';

const base = {
  WORKER_DATABASE_URL: 'postgresql://crm_worker:x@localhost/crm',
  SMTP_URL: 'smtp://localhost:1025',
  WEB_BASE_URL: 'http://localhost:5173/',
  ENCRYPTION_KEYS: `1:${randomBytes(32).toString('base64')}`,
};

describe('loadWorkerConfig', () => {
  it('usa padrões e normaliza a URL do painel', () => {
    const config = loadWorkerConfig(base);
    expect(config).toMatchObject({
      nodeEnv: 'development',
      logLevel: 'info',
      shutdownTimeoutMs: 25000,
      maxAttempts: 8,
    });
    expect(config.webBaseUrl).toBe('http://localhost:5173');
  });

  it('rejeita valores inválidos sem ecoar o valor', () => {
    expect(() => loadWorkerConfig({ ...base, LOG_LEVEL: 'segredo-123' })).toThrow(
      'Variável de ambiente inválida: LOG_LEVEL',
    );
    expect(() => loadWorkerConfig({ ...base, LOG_LEVEL: 'segredo-123' })).not.toThrow(/segredo/);
    expect(() => loadWorkerConfig({ ...base, SHUTDOWN_TIMEOUT_MS: '-1' })).toThrow(/SHUTDOWN_TIMEOUT_MS/);
    expect(() => loadWorkerConfig({ ...base, ENCRYPTION_KEYS: '1:segredo' })).toThrow(
      'Variável de ambiente inválida: ENCRYPTION_KEYS',
    );
    expect(() => loadWorkerConfig({ ...base, WORKER_DATABASE_URL: undefined })).toThrow(
      /WORKER_DATABASE_URL/,
    );
  });

  it('produção exige links https', () => {
    expect(() => loadWorkerConfig({ ...base, NODE_ENV: 'production' })).toThrow(/WEB_BASE_URL/);
  });
});
