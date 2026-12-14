import createFetchClient, { type Middleware } from 'openapi-fetch';
import type { paths } from './schema.js';

export type { paths } from './schema.js';

export interface ApiClientOptions {
  baseUrl: string;
  /** Lê o token CSRF (cookie `__Host-csrf`). Sem ele, métodos que alteram estado recebem `403 CSRF_FAILED`. */
  getCsrfToken?: () => string | undefined;
  /**
   * Chamado quando uma ação exige confirmação recente do MFA (`401 STEP_UP_REQUIRED`). A interface pede o código,
   * chama `POST /auth/mfa/verify` e resolve `true` para repetir a ação, ou `false` se a pessoa desistir.
   */
  onStepUpRequired?: () => Promise<boolean>;
  /** Implementação de fetch; por padrão a global. Útil em testes. */
  fetch?: typeof globalThis.fetch;
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
export const CSRF_HEADER = 'X-CSRF-Token';
const CSRF_PATH = '/api/v1/auth/csrf';

/** Lê o código de erro de uma resposta Problem Details sem consumir o corpo original. */
async function problemCode(response: Response): Promise<string | undefined> {
  if (!response.headers.get('content-type')?.includes('problem+json')) return undefined;
  try {
    return ((await response.clone().json()) as { code?: string }).code;
  } catch {
    return undefined;
  }
}

/** Lê o cookie CSRF no navegador. */
export function readCsrfCookie(cookieSource: string = globalThis.document?.cookie ?? ''): string | undefined {
  for (const part of cookieSource.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === '__Host-csrf') return decodeURIComponent(rest.join('='));
  }
  return undefined;
}

/**
 * Cliente tipado gerado a partir do OpenAPI da API (API §13).
 * Tipos em `schema.d.ts` são gerados por `pnpm --filter @crm/api-client generate`; não edite à mão.
 *
 * Comportamentos automáticos:
 * - envia cookies e o cabeçalho `X-CSRF-Token` em métodos que alteram estado;
 * - em `403 CSRF_FAILED`, renova o token (`GET /auth/csrf`) e repete a requisição uma vez;
 * - em `401 STEP_UP_REQUIRED`, chama `onStepUpRequired` e, se confirmado, repete a requisição uma vez.
 */
export function createApiClient({
  baseUrl,
  getCsrfToken = readCsrfCookie,
  onStepUpRequired,
  fetch,
}: ApiClientOptions) {
  const fetchImpl = fetch ?? globalThis.fetch.bind(globalThis);
  const client = createFetchClient<paths>({ baseUrl, credentials: 'include', fetch: fetchImpl });
  /** Cópias das requisições inseguras, para poder repetir (o corpo original é consumido no envio). */
  const replays = new WeakMap<Request, Request>();

  const withCsrf = (request: Request): Request => {
    const token = getCsrfToken();
    if (token && UNSAFE_METHODS.has(request.method)) request.headers.set(CSRF_HEADER, token);
    return request;
  };

  const csrfAndRetry: Middleware = {
    onRequest({ request }) {
      const prepared = withCsrf(request);
      if (UNSAFE_METHODS.has(prepared.method)) replays.set(prepared, prepared.clone());
      return prepared;
    },
    async onResponse({ request, response }) {
      const replay = replays.get(request);
      if (!replay || response.ok) return response;
      const code = await problemCode(response);

      if (response.status === 403 && code === 'CSRF_FAILED') {
        // Ex.: a sessão expirou e o token estava amarrado a ela. Pega um token novo e tenta uma vez.
        await fetchImpl(new URL(CSRF_PATH, baseUrl), { credentials: 'include' });
        return fetchImpl(withCsrf(replay));
      }
      if (response.status === 401 && code === 'STEP_UP_REQUIRED' && onStepUpRequired) {
        if (!(await onStepUpRequired())) return response;
        return fetchImpl(withCsrf(replay));
      }
      return response;
    },
  };
  client.use(csrfAndRetry);
  return client;
}

export type ApiClient = ReturnType<typeof createApiClient>;
