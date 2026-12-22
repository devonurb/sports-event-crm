import { render } from '@testing-library/react';
import { QueryClient } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { createApiClient } from '@crm/api-client';
import { AppProviders } from '../app.js';
import { createStepUpBridge } from '../lib/step-up.js';
import { routes } from '../routes.js';

export interface Call {
  method: string;
  path: string;
  body: unknown;
  csrf: string | null;
  ifMatch: string | null;
  idempotencyKey: string | null;
}

type Handler = (call: Call) => Response | Promise<Response>;

export const ok = (data: unknown, status = 200) =>
  new Response(JSON.stringify({ data, meta: { requestId: 'r' } }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });

export const problem = (
  status: number,
  code: string,
  extra: Record<string, unknown> = {},
  headers: Record<string, string> = {},
) =>
  new Response(JSON.stringify({ type: 'about:blank', title: code, status, code, requestId: 'r', ...extra }), {
    status,
    headers: { 'Content-Type': 'application/problem+json', ...headers },
  });

export const account = (over: Record<string, unknown> = {}) => ({
  id: '0190a000-0000-7000-8000-000000000001',
  email: 'ana@exemplo.com',
  fullName: 'Ana Souza',
  emailVerified: true,
  mfaEnabled: false,
  mfaPending: false,
  organizations: [],
  ...over,
});

/**
 * Monta o app numa rota com uma API falsa. `routes` mapeia "MÉTODO /caminho" → resposta (ou função); a rota
 * não mapeada falha o teste. Usa o cliente real, com o middleware de CSRF e step-up.
 */
export function renderApp(path: string, handlers: Record<string, Handler | Response>) {
  const calls: Call[] = [];
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const url = new URL(request.url);
    const text = request.method === 'GET' ? '' : await request.text();
    const call: Call = {
      method: request.method,
      path: url.pathname.replace('/api/v1', ''),
      body: text ? JSON.parse(text) : undefined,
      csrf: request.headers.get('X-CSRF-Token'),
      ifMatch: request.headers.get('If-Match'),
      idempotencyKey: request.headers.get('Idempotency-Key'),
    };
    calls.push(call);
    const key = `${call.method} ${call.path}`;
    const handler = handlers[key];
    if (!handler) throw new Error(`Rota sem resposta no teste: ${key}`);
    return typeof handler === 'function' ? handler(call) : handler.clone();
  };
  const stepUp = createStepUpBridge();
  const client = createApiClient({
    baseUrl: 'http://app.test',
    getCsrfToken: () => 'csrf-token',
    onStepUpRequired: () => stepUp.request(),
    fetch: fetchImpl,
  });
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <AppProviders client={client} queryClient={queryClient} stepUp={stepUp}>
      <RouterProvider router={router} />
    </AppProviders>,
  );
  return { calls, router };
}
