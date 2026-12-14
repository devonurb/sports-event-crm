import createFetchClient, { type Middleware } from 'openapi-fetch';
import type { paths } from './schema.js';

export type { paths } from './schema.js';

export interface ApiClientOptions {
  baseUrl: string;
  /** Lê o token CSRF (cookie `__Host-csrf`); usado a partir do S1 (API §3.1). */
  getCsrfToken?: () => string | undefined;
  /** Implementação de fetch; por padrão a global. Útil em testes. */
  fetch?: typeof globalThis.fetch;
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Cliente tipado gerado a partir do OpenAPI da API (API §13).
 * Tipos em `schema.d.ts` são gerados por `pnpm --filter @crm/api-client generate`; não edite à mão.
 */
export function createApiClient({ baseUrl, getCsrfToken, fetch }: ApiClientOptions) {
  const client = createFetchClient<paths>({ baseUrl, credentials: 'include', ...(fetch ? { fetch } : {}) });
  const csrf: Middleware = {
    onRequest({ request }) {
      const token = getCsrfToken?.();
      if (token && UNSAFE_METHODS.has(request.method)) request.headers.set('X-CSRF-Token', token);
      return request;
    },
  };
  client.use(csrf);
  return client;
}

export type ApiClient = ReturnType<typeof createApiClient>;
