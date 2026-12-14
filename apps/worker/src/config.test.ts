import { describe, expect, it } from 'vitest';
import { loadWorkerConfig } from './config.js';

describe('loadWorkerConfig', () => {
  it('usa padrões', () => {
    expect(loadWorkerConfig({})).toEqual({
      nodeEnv: 'development',
      logLevel: 'info',
      shutdownTimeoutMs: 25000,
    });
  });

  it('rejeita valores inválidos sem ecoar o valor', () => {
    expect(() => loadWorkerConfig({ LOG_LEVEL: 'segredo-123' })).toThrow(
      'Variável de ambiente inválida: LOG_LEVEL',
    );
    expect(() => loadWorkerConfig({ LOG_LEVEL: 'segredo-123' })).not.toThrow(/segredo/);
    expect(() => loadWorkerConfig({ SHUTDOWN_TIMEOUT_MS: '-1' })).toThrow(/SHUTDOWN_TIMEOUT_MS/);
  });
});
