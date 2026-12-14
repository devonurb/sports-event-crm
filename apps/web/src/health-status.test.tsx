import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createApiClient } from '@crm/api-client';
import { HealthStatus } from './health-status.js';
import { ApiProvider } from './lib/api-context.js';

function renderWith(fetchImpl: typeof fetch) {
  const client = createApiClient({ baseUrl: 'http://api.test', fetch: fetchImpl });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ApiProvider client={client}>
        <HealthStatus />
      </ApiProvider>
    </QueryClientProvider>,
  );
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const body = (status: 'ok' | 'degraded') => ({
  data: { status, version: '1.2.3', checks: { database: status === 'ok' ? 'ok' : 'error' } },
  meta: { requestId: 'r1' },
});

afterEach(cleanup);

describe('HealthStatus', () => {
  it('mostra API operacional', async () => {
    renderWith(async () => json(200, body('ok')));
    expect(await screen.findByText(/API operacional \(versão 1.2.3\)/)).toBeTruthy();
  });

  it('mostra API degradada no 503', async () => {
    renderWith(async () => json(503, body('degraded')));
    expect(await screen.findByText(/API degradada/)).toBeTruthy();
  });

  it('mostra indisponível em falha de rede', async () => {
    renderWith(async () => {
      throw new TypeError('network');
    });
    expect(await screen.findByRole('alert')).toBeTruthy();
  });
});
