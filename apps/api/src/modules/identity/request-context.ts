import type { Request } from 'express';
import { getRequestId } from '../../common/logging/request-id';
import type { AuthContext, ClientInfo } from './session.service';

export interface RequestWithAuth extends Request {
  auth?: AuthContext;
}

export interface RequestMeta extends ClientInfo {
  requestId: string;
}

export function requestMeta(req: Request): RequestMeta {
  const userAgent = req.headers['user-agent'];
  return {
    ip: req.ip ?? null,
    userAgent: typeof userAgent === 'string' ? userAgent.slice(0, 255) : null,
    requestId: getRequestId(req),
  };
}
