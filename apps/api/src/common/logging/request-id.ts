import type { IncomingMessage, ServerResponse } from 'node:http';
import { requestIdSchema } from '@crm/validation';
import { uuidv7 } from '@crm/shared-types';

export const REQUEST_ID_HEADER = 'x-request-id';

/**
 * Usa o `X-Request-Id` do cliente se for seguro (API §2.7); senão gera um novo.
 * O valor volta no cabeçalho, nos logs, nos erros e em `meta.requestId`.
 */
export function resolveRequestId(req: IncomingMessage, res: ServerResponse): string {
  const incoming = req.headers[REQUEST_ID_HEADER];
  const candidate = Array.isArray(incoming) ? incoming[0] : incoming;
  const id = candidate && requestIdSchema.safeParse(candidate).success ? candidate : `req_${uuidv7()}`;
  res.setHeader('X-Request-Id', id);
  return id;
}

export function getRequestId(req: unknown): string {
  const id = (req as { id?: unknown } | undefined)?.id;
  return typeof id === 'string' ? id : 'unknown';
}
