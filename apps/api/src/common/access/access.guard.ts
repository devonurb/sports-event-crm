import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiError } from '../errors/api-error';
import { CSRF_COOKIE, CSRF_HEADER, CsrfService } from '../../modules/identity/csrf.service';
import type { RequestWithAuth } from '../../modules/identity/request-context';
import { SESSION_COOKIE, STEP_UP_WINDOW_MS, SessionService } from '../../modules/identity/session.service';
import { ENV, type Env } from '../../config/env';
import { Inject } from '@nestjs/common';
import {
  AUTHENTICATED,
  IS_PUBLIC,
  REQUIRED_PERMISSION,
  SKIP_CSRF,
  STEP_UP,
  type AuthenticatedOptions,
  type PermissionRequirement,
} from './access.decorators';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Guard global, em três passos:
 * 1. Resolve a sessão do cookie `__Host-sid` (sem cookie ou inválida: requisição anônima).
 * 2. CSRF em todo método que altera estado (API §3.1): `Origin` permitido + double-submit amarrado à sessão.
 * 3. Acesso "negado por padrão" (RBAC §1.1): `@Public`, `@Authenticated`, `@StepUp`, `@RequirePermission`;
 *    rota sem declaração é negada e registrada como erro.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  private readonly logger = new Logger(AccessGuard.name);
  private readonly allowedOrigins: Set<string>;

  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly csrf: CsrfService,
    @Inject(ENV) env: Env,
  ) {
    this.allowedOrigins = new Set(env.CORS_ORIGINS);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return false;
    const req = context.switchToHttp().getRequest<RequestWithAuth>();
    const targets = [context.getHandler(), context.getClass()];
    const meta = <T>(key: string) => this.reflector.getAllAndOverride<T | undefined>(key, targets);

    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    req.auth = (await this.sessions.resolve(cookies[SESSION_COOKIE])) ?? undefined;

    if (!SAFE_METHODS.has(req.method) && !meta<boolean>(SKIP_CSRF)) this.checkCsrf(req, cookies);

    if (meta<boolean>(IS_PUBLIC)) return true;

    const authenticated = meta<Required<AuthenticatedOptions>>(AUTHENTICATED);
    const permission = meta<PermissionRequirement>(REQUIRED_PERMISSION);
    if (!authenticated && !permission) {
      this.logger.error(
        { handler: `${context.getClass().name}.${context.getHandler().name}` },
        'Rota sem @Public, @Authenticated ou @RequirePermission: acesso negado',
      );
      throw new ApiError('FORBIDDEN');
    }

    const auth = req.auth;
    if (!auth) throw new ApiError('UNAUTHENTICATED');
    if (auth.partial && !authenticated?.allowPartial) {
      throw new ApiError('UNAUTHENTICATED', 'Conclua a verificação em duas etapas.');
    }

    if (meta<boolean>(STEP_UP)) {
      if (!auth.mfaEnabled) throw new ApiError('MFA_REQUIRED');
      const verifiedAt = auth.mfaVerifiedAt?.getTime() ?? 0;
      if (Date.now() - verifiedAt > STEP_UP_WINDOW_MS) throw new ApiError('STEP_UP_REQUIRED');
    }

    // Permissões do catálogo chegam no S2 (S2-04). Até lá, rota com permissão é negada a todos.
    if (permission) throw new ApiError('FORBIDDEN');
    return true;
  }

  private checkCsrf(req: RequestWithAuth, cookies: Record<string, string | undefined>): void {
    const origin = req.headers.origin;
    if (origin !== undefined) {
      if (!this.allowedOrigins.has(origin)) throw new ApiError('CSRF_FAILED', 'Origem não permitida.');
    } else if (req.headers['sec-fetch-site'] !== 'same-origin') {
      // Navegadores enviam Origin em todo POST/PUT/PATCH/DELETE; ausência só é aceita em mesma origem declarada.
      throw new ApiError('CSRF_FAILED', 'Origem ausente.');
    }
    const header = req.headers[CSRF_HEADER];
    const headerToken = Array.isArray(header) ? undefined : header;
    if (!this.csrf.verify(req.auth?.sessionId ?? null, cookies[CSRF_COOKIE], headerToken)) {
      throw new ApiError('CSRF_FAILED');
    }
  }
}
