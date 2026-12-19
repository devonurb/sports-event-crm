import { Inject, Injectable, Logger } from '@nestjs/common';
import type { PermissionKey } from '@crm/shared-types';
import { AuditService } from '../audit/audit.service';
import { TenantDb } from '../../database/tenant-db';
import { requestMeta, type RequestWithAuth } from '../../modules/identity/request-context';
import { RATE_LIMIT_STORE, type RateLimitStore } from '../security/rate-limit';
import type { ActorContext } from './actor';

const SAMPLE_EVERY = 10;
const WINDOW_S = 60;

/**
 * `authz.denied` amostrado (RBAC §10): 1 a cada 10 negativas por usuário e minuto, para detectar varredura sem
 * inundar a auditoria. Falha ao registrar nunca muda a resposta da requisição.
 */
@Injectable()
export class AuthzDeniedRecorder {
  private readonly logger = new Logger(AuthzDeniedRecorder.name);

  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    @Inject(RATE_LIMIT_STORE) private readonly counters: RateLimitStore,
  ) {}

  async record(
    actor: ActorContext,
    permission: PermissionKey,
    reason: string,
    req: RequestWithAuth,
  ): Promise<void> {
    try {
      const { count } = await this.counters.hit(`authz-denied:${actor.userId}`, WINDOW_S);
      if (count % SAMPLE_EVERY !== 1) return;
      const meta = requestMeta(req);
      await this.db.run({ organizationId: actor.organizationId, userId: actor.userId }, (tx) =>
        this.audit.record(tx, {
          organizationId: actor.organizationId,
          action: 'authz.denied',
          actorType: 'USER',
          actorId: actor.userId,
          entityType: 'route',
          metadata: {
            permission,
            reason,
            method: req.method,
            route: req.route?.path ?? null,
            sampledCount: count,
          },
          ip: meta.ip,
          requestId: meta.requestId,
        }),
      );
    } catch (error) {
      this.logger.warn({ err: error }, 'Falha ao registrar authz.denied');
    }
  }
}
