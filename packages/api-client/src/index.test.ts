import { describe, expect, it } from 'vitest';
import { createApiClient, readCsrfCookie } from './index.js';

const problem = (status: number, code: string) =>
  new Response(JSON.stringify({ code, status }), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  });
const ok = (data: unknown) =>
  new Response(JSON.stringify({ data, meta: { requestId: 'r' } }), {
    headers: { 'Content-Type': 'application/json' },
  });

function recorder(responses: Response[]) {
  const seen: { method: string; url: string; csrf: string | null; body: string | null }[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    seen.push({
      method: request.method,
      url: new URL(request.url).pathname,
      csrf: request.headers.get('X-CSRF-Token'),
      body: request.method === 'GET' ? null : await request.text(),
    });
    return responses.shift() ?? ok({});
  };
  return { seen, fetchImpl };
}

describe('createApiClient', () => {
  it('envia cookies e só manda X-CSRF-Token em métodos inseguros', async () => {
    const { seen, fetchImpl } = recorder([ok({}), ok({ mfaRequired: false })]);
    const client = createApiClient({
      baseUrl: 'http://api.test',
      getCsrfToken: () => 'tok',
      fetch: fetchImpl,
    });
    await client.GET('/api/v1/account');
    await client.POST('/api/v1/auth/login', { body: { email: 'a@b.co', password: 'x' } });
    expect(seen[0]!.csrf).toBeNull();
    expect(seen[1]!.csrf).toBe('tok');
  });

  it('CSRF_FAILED: renova o token e repete a mesma requisição uma vez, com o corpo', async () => {
    let token = 'velho';
    const { seen, fetchImpl } = recorder([
      problem(403, 'CSRF_FAILED'),
      ok({ csrfToken: 'novo' }),
      ok({ mfaRequired: false }),
    ]);
    const client = createApiClient({
      baseUrl: 'http://api.test',
      getCsrfToken: () => token,
      fetch: async (input, init) => {
        if (String(input instanceof Request ? input.url : input).endsWith('/auth/csrf')) token = 'novo';
        return fetchImpl(input, init);
      },
    });
    const res = await client.POST('/api/v1/auth/login', { body: { email: 'a@b.co', password: 'x' } });
    expect(res.data?.data).toEqual({ mfaRequired: false });
    expect(seen.map((s) => `${s.method} ${s.url} ${s.csrf}`)).toEqual([
      'POST /api/v1/auth/login velho',
      'GET /api/v1/auth/csrf null',
      'POST /api/v1/auth/login novo',
    ]);
    expect(seen[2]!.body).toBe(seen[0]!.body);
  });

  it('STEP_UP_REQUIRED: pede o código e repete; se a pessoa desistir, devolve o erro', async () => {
    const { seen, fetchImpl } = recorder([problem(401, 'STEP_UP_REQUIRED'), ok({ recoveryCodes: ['A'] })]);
    let prompts = 0;
    const client = createApiClient({
      baseUrl: 'http://api.test',
      getCsrfToken: () => 't',
      fetch: fetchImpl,
      onStepUpRequired: async () => {
        prompts++;
        return true;
      },
    });
    const res = await client.POST('/api/v1/account/mfa/recovery-codes');
    expect(prompts).toBe(1);
    expect(res.data?.data).toEqual({ recoveryCodes: ['A'] });
    expect(seen).toHaveLength(2);

    const declined = recorder([problem(401, 'STEP_UP_REQUIRED')]);
    const client2 = createApiClient({
      baseUrl: 'http://api.test',
      getCsrfToken: () => 't',
      fetch: declined.fetchImpl,
      onStepUpRequired: async () => false,
    });
    const res2 = await client2.POST('/api/v1/account/mfa/recovery-codes');
    expect(res2.response.status).toBe(401);
    expect(declined.seen).toHaveLength(1);
  });

  it('lê o cookie CSRF', () => {
    expect(readCsrfCookie('a=1; __Host-csrf=abc.def%3D; b=2')).toBe('abc.def=');
    expect(readCsrfCookie('a=1')).toBeUndefined();
  });
});
