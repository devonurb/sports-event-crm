import { describe, expect, it } from 'vitest';
import { createApiClient } from './index.js';

describe('createApiClient', () => {
  it('envia cookies e só manda X-CSRF-Token em métodos inseguros', async () => {
    const seen: Request[] = [];
    const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(input instanceof Request ? input : new Request(input, init));
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    };
    const client = createApiClient({
      baseUrl: 'http://api.test',
      getCsrfToken: () => 'tok',
      fetch: fetchImpl,
    });
    await client.GET('/api/v1/health');
    // Rota inexistente no contrato: usamos o cliente sem tipos para exercitar o POST.
    await (client as unknown as { POST: (p: string, o: object) => Promise<unknown> }).POST('/api/v1/x', {
      body: {},
    });
    expect(seen[0]?.headers.get('X-CSRF-Token')).toBeNull();
    expect(seen[0]?.credentials).toBe('include');
    expect(seen[1]?.headers.get('X-CSRF-Token')).toBe('tok');
  });
});
