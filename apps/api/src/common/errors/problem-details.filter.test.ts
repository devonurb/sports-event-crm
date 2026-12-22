import type { ArgumentsHost } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { ProblemDetailsFilter } from './problem-details.filter';

function respond(exception: unknown) {
  const headers: Record<string, string> = {};
  let status = 0;
  let body: Record<string, unknown> = {};
  const res = {
    setHeader: (k: string, v: string) => (headers[k] = v),
    status: (s: number) => ((status = s), res),
    type: () => res,
    json: (b: Record<string, unknown>) => (body = b),
  };
  const host = {
    switchToHttp: () => ({ getRequest: () => ({ headers: {} }), getResponse: () => res }),
  } as unknown as ArgumentsHost;
  new ProblemDetailsFilter().catch(exception, host);
  return { status, headers, body };
}

describe('ProblemDetailsFilter', () => {
  it('pool de conexões esgotado vira 503 com Retry-After, sem detalhe interno', () => {
    const err = Object.assign(
      new Error('Transaction API error: Unable to start a transaction in the given time.'),
      {
        code: 'P2028',
      },
    );
    const out = respond(err);
    expect(out.status).toBe(503);
    expect(out.headers['Retry-After']).toBe('2');
    expect(out.body.code).toBe('SERVICE_UNAVAILABLE');
    expect(JSON.stringify(out.body)).not.toContain('Transaction API');
  });

  it('erro qualquer continua 500 sem Retry-After', () => {
    const out = respond(new Error('boom'));
    expect(out.status).toBe(500);
    expect(out.headers['Retry-After']).toBeUndefined();
  });
});
