import type { Request, Response } from 'express';
import { ApiError } from '../errors/api-error';

/**
 * Concorrência otimista (API §2.6): o recurso devolve `ETag: "<versão>"`; `PATCH`/`PUT`/`DELETE` exigem
 * `If-Match` com a mesma versão. Sem o cabeçalho → `428`; versão diferente → `412`.
 */
export function setEtag(res: Response, version: number): void {
  res.setHeader('ETag', `"${version}"`);
}

export function ifMatchVersion(req: Request): number {
  const header = req.headers['if-match'];
  if (header === undefined) throw new ApiError('PRECONDITION_REQUIRED');
  const match = /^(?:W\/)?"(\d{1,9})"$/.exec(String(header).trim());
  if (!match) throw new ApiError('PRECONDITION_FAILED');
  return Number(match[1]);
}
