import { Writable } from 'node:stream';
import pino from 'pino';
import { describe, expect, it } from 'vitest';
import { loadEnv } from '../../config/env';
import { buildPinoHttpOptions } from './logger.module';
import { REDACTED, redactDeep, redactString, safeUrlPath } from './redact';

describe('redação de logs', () => {
  it('mascara campos sensíveis em qualquer profundidade', () => {
    const out = redactDeep({
      participant: { id: 'p1', email: 'maria@example.com', phone: '+5511999990000', documentNumber: '1' },
      items: [{ answers: { health: 'asma' }, checkinToken: 'abc', publicToken: 'def' }],
      headers: { authorization: 'Bearer x', cookie: 'sid=1', 'x-csrf-token': 't' },
      password: 'segredo',
      organizationId: 'org-1',
    });
    expect(out).toEqual({
      participant: { id: 'p1', email: REDACTED, phone: REDACTED, documentNumber: REDACTED },
      items: [{ answers: REDACTED, checkinToken: REDACTED, publicToken: REDACTED }],
      headers: { authorization: REDACTED, cookie: REDACTED, 'x-csrf-token': REDACTED },
      password: REDACTED,
      organizationId: 'org-1',
    });
  });

  it('mascara e-mail, CPF e CNPJ dentro de textos', () => {
    expect(redactString('falha ao enviar para maria@example.com')).toBe(`falha ao enviar para ${REDACTED}`);
    expect(redactString('cpf 123.456.789-09 e 12345678909')).toBe(`cpf ${REDACTED} e ${REDACTED}`);
    expect(redactString('cnpj 12.345.678/0001-95')).toBe(`cnpj ${REDACTED}`);
  });

  it('mantém códigos de erro e identificadores técnicos', () => {
    expect(redactDeep({ code: 'NOT_FOUND', requestId: 'req_1', documentVersionId: 'dv1' })).toEqual({
      code: 'NOT_FOUND',
      requestId: 'req_1',
      documentVersionId: 'dv1',
    });
  });

  it('trata ciclos, profundidade, bigint e erros', () => {
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    expect(redactDeep(cyclic)).toEqual({ a: 1, self: '[CIRCULAR]' });
    expect(redactDeep({ amount: 10n })).toEqual({ amount: '10' });
    const err = redactDeep(new Error('usuário maria@example.com não encontrado')) as { message: string };
    expect(err.message).toBe(`usuário ${REDACTED} não encontrado`);
  });

  it('omite a query string das URLs', () => {
    expect(safeUrlPath('/api/v1/participants?q=12345678909')).toBe('/api/v1/participants?[query omitted]');
    expect(safeUrlPath('/api/v1/health')).toBe('/api/v1/health');
  });

  it('a configuração real do logger não deixa dado pessoal sair', () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk, _enc, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const env = loadEnv({
      APP_DATABASE_URL: 'postgresql://x',
      REDIS_URL: 'redis://x',
      ENCRYPTION_KEYS: '1:x',
      DOCUMENT_HASH_KEYS: '1:x',
      CSRF_SECRET: 'x'.repeat(32),
      NODE_ENV: 'test',
      LOG_LEVEL: 'info',
    });
    const { level, formatters, hooks } = buildPinoHttpOptions(env);
    const logger = pino({ level, formatters, hooks }, sink);

    logger.info(
      { participant: { email: 'ana@example.com' }, cpf: '12345678909' },
      'inscrição de ana@example.com',
    );
    logger.warn('documento 123.456.789-09 recusado');

    const output = lines.join('');
    expect(output).not.toContain('ana@example.com');
    expect(output).not.toContain('12345678909');
    expect(output).not.toContain('123.456.789-09');
    expect(output).toContain(REDACTED);
  });
});
