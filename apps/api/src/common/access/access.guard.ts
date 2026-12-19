import { CanActivate, ExecutionContext, Inject, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { effectivePermissions, isUuid, permissionDefinition, type PermissionKey } from '@crm/shared-types';
import { ApiError } from '../errors/api-error';
import { CSRF_COOKIE, CSRF_HEADER, CsrfService } from '../../modules/identity/csrf.service';
import type { RequestWithAuth } from '../../modules/identity/request-context';
import {
  SESSION_COOKIE,
  STEP_UP_WINDOW_MS,
  SessionService,
  type AuthContext,
} from '../../modules/identity/session.service';
import { ENV, type Env } from '../../config/env';
import type { RequestWithTenant } from '../../database/tenant-transaction.interceptor';
import {
  AUTHENTICATED,
  IS_PUBLIC,
  ORG_MEMBER,
  ORG_SLUG_PARAM,
  REQUIRED_PERMISSION,
  SKIP_CSRF,
  STEP_UP,
  type AuthenticatedOptions,
  type PermissionRequirement,
} from './access.decorators';
import { actorCan, type ActorContext } from './actor';
import { AuthzDeniedRecorder } from './authz-denied';
import { MembershipResolver } from './membership-resolver';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Com a organização suspensa, só o necessário para cumprir obrigações (RBAC §8.1). */
const ALLOWED_WHEN_SUSPENDED = new Set<PermissionKey>([
  'finance.read_event',
  'finance.read_org',
  'finance.export',
  'orders.read',
  'registrations.read',
  'participants.export',
  'refunds.approve',
]);

type GuardedRequest = RequestWithAuth & RequestWithTenant & { actor?: ActorContext };

/**
 * Guard global:
 * 1. Resolve a sessão do cookie `__Host-sid` (sem cookie ou inválida: requisição anônima).
 * 2. CSRF em todo método que altera estado (API §3.1): `Origin` permitido + double-submit amarrado à sessão.
 * 3. Acesso "negado por padrão" (RBAC §1.1): `@Public`, `@Authenticated`, `@StepUp`, `@OrgMember`,
 *    `@RequirePermission`; rota sem declaração é negada e registrada como erro.
 * 4. Rotas de organização (RBAC §9.1): membership ativa pelo slug (senão 404), suspensão (423), permissão (403),
 *    MFA da permissão, escopo do evento da rota; preenche `req.actor` e `req.tenant` (transação com RLS).
 */
@Injectable()
export class AccessGuard implements CanActivate {
  private readonly logger = new Logger(AccessGuard.name);
  private readonly allowedOrigins: Set<string>;

  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
    private readonly csrf: CsrfService,
    private readonly memberships: MembershipResolver,
    private readonly denied: AuthzDeniedRecorder,
    @Inject(ENV) env: Env,
  ) {
    this.allowedOrigins = new Set(env.CORS_ORIGINS);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getType() !== 'http') return false;
    const req = context.switchToHttp().getRequest<GuardedRequest>();
    const targets = [context.getHandler(), context.getClass()];
    const meta = <T>(key: string) => this.reflector.getAllAndOverride<T | undefined>(key, targets);

    const cookies = (req.cookies ?? {}) as Record<string, string | undefined>;
    req.auth = (await this.sessions.resolve(cookies[SESSION_COOKIE])) ?? undefined;

    if (!SAFE_METHODS.has(req.method) && !meta<boolean>(SKIP_CSRF)) this.checkCsrf(req, cookies);

    if (meta<boolean>(IS_PUBLIC)) return true;

    const authenticated = meta<Required<AuthenticatedOptions>>(AUTHENTICATED);
    const permission = meta<PermissionRequirement>(REQUIRED_PERMISSION);
    const orgMember = meta<boolean>(ORG_MEMBER);
    if (!authenticated && !permission && !orgMember) {
      this.logger.error(
        { handler: `${context.getClass().name}.${context.getHandler().name}` },
        'Rota sem @Public, @Authenticated, @OrgMember ou @RequirePermission: acesso negado',
      );
      throw new ApiError('FORBIDDEN');
    }

    const auth = req.auth;
    if (!auth) throw new ApiError('UNAUTHENTICATED');
    if (auth.partial && !authenticated?.allowPartial) {
      throw new ApiError('UNAUTHENTICATED', 'Conclua a verificação em duas etapas.');
    }

    if (meta<boolean>(STEP_UP)) this.checkStepUp(auth);

    if (permission || orgMember) await this.authorizeInOrganization(req, auth, permission);
    return true;
  }

  private async authorizeInOrganization(
    req: GuardedRequest,
    auth: AuthContext,
    requirement: PermissionRequirement | undefined,
  ): Promise<void> {
    const slug = req.params?.[ORG_SLUG_PARAM];
    if (typeof slug !== 'string' || slug.length === 0) {
      throw new Error(`Rota de organização sem o parâmetro :${ORG_SLUG_PARAM}`);
    }
    // Não membro, membro revogado ou organização inexistente: a mesma resposta (RBAC §1.6).
    const membership = await this.memberships.resolve(auth.userId, slug.toLowerCase());
    if (!membership) throw new ApiError('NOT_FOUND');

    const actor: ActorContext = {
      userId: auth.userId,
      sessionId: auth.sessionId,
      organizationId: membership.organization.id,
      organizationSlug: membership.organization.slug,
      organizationStatus: membership.organization.status,
      membershipId: membership.membershipId,
      role: membership.role,
      rolePermissions: membership.rolePermissions,
      permissions: new Set(
        effectivePermissions({
          roleKey: membership.role.isSystem ? membership.role.key : `custom:${membership.role.id}`,
          rolePermissions: membership.rolePermissions,
          allEvents: membership.allEvents,
          mfaEnabled: auth.mfaEnabled,
        }),
      ),
      eventScope: membership.allEvents ? { all: true } : { all: false, eventIds: membership.eventIds },
      mfaEnabled: auth.mfaEnabled,
      mfaVerifiedAt: auth.mfaVerifiedAt,
    };
    req.actor = actor;
    req.tenant = { organizationId: actor.organizationId, userId: actor.userId };

    if (!requirement) return;
    const key = requirement.permission;

    if (actor.organizationStatus === 'SUSPENDED' && !ALLOWED_WHEN_SUSPENDED.has(key)) {
      throw new ApiError('ORGANIZATION_SUSPENDED');
    }
    if (!actor.permissions.has(key)) {
      await this.denied.record(actor, key, 'missing_permission', req);
      // Tem no papel, mas está inativa por falta de MFA (RBAC §6): a interface leva à configuração.
      if (actor.rolePermissions.includes(key) && !actor.mfaEnabled) throw new ApiError('MFA_REQUIRED');
      throw new ApiError('FORBIDDEN');
    }
    if (requirement.event === 'fromParam') {
      const eventId = req.params?.eventId;
      if (typeof eventId !== 'string' || !isUuid(eventId) || !actorCan(actor, key, eventId)) {
        await this.denied.record(actor, key, 'event_out_of_scope', req);
        throw new ApiError('NOT_FOUND');
      }
    }
    if (permissionDefinition(key).requiresMfa) this.checkStepUp(auth);
  }

  private checkStepUp(auth: AuthContext): void {
    if (!auth.mfaEnabled) throw new ApiError('MFA_REQUIRED');
    const verifiedAt = auth.mfaVerifiedAt?.getTime() ?? 0;
    if (Date.now() - verifiedAt > STEP_UP_WINDOW_MS) throw new ApiError('STEP_UP_REQUIRED');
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
