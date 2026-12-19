import { Injectable } from '@nestjs/common';
import { isUuid } from '@crm/shared-types';
import type { AuditLogQuery, AuditLogResponse } from '@crm/validation';
import type { Prisma } from '@prisma/client';
import { ApiError } from '../../common/errors/api-error';
import { Paginated } from '../../common/http/envelope.interceptor';
import { TenantDb } from '../../database/tenant-db';

/** Trilha de auditoria da organização (API §5.1), paginada por cursor (id UUID v7 é ordenado no tempo). */
@Injectable()
export class AuditLogsService {
  constructor(private readonly db: TenantDb) {}

  async list(query: AuditLogQuery): Promise<Paginated<AuditLogResponse>> {
    if (query.cursor !== undefined && !isUuid(query.cursor))
      throw new ApiError('VALIDATION_FAILED', 'Cursor inválido.');
    const tx = this.db.client();
    const where: Prisma.AuditLogWhereInput = {
      ...(query.actorId ? { actorId: query.actorId } : {}),
      ...(query.action ? { action: query.action } : {}),
      ...(query.entityType ? { entityType: query.entityType } : {}),
      ...(query.entityId ? { entityId: query.entityId } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lt: new Date(query.to) } : {}),
            },
          }
        : {}),
      ...(query.cursor ? { id: { lt: query.cursor } } : {}),
    };
    // A RLS restringe à organização da rota; logs de plataforma (organization_id nulo) não aparecem.
    const rows = await tx.auditLog.findMany({ where, orderBy: { id: 'desc' }, take: query.limit + 1 });
    const page = rows.slice(0, query.limit);
    const actorIds = [...new Set(page.map((r) => r.actorId).filter((id): id is string => id !== null))];
    const users = actorIds.length
      ? await tx.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, fullName: true } })
      : [];
    const names = new Map(users.map((u) => [u.id, u.fullName]));
    return new Paginated(
      page.map((r) => ({
        id: r.id,
        actorType: r.actorType,
        actor: r.actorId ? { id: r.actorId, fullName: names.get(r.actorId) ?? null } : null,
        action: r.action,
        entityType: r.entityType,
        entityId: r.entityId,
        metadata: (r.metadata as Record<string, unknown> | null) ?? null,
        ip: r.ip,
        requestId: r.requestId,
        createdAt: r.createdAt.toISOString(),
      })),
      rows.length > query.limit ? page[page.length - 1]!.id : null,
    );
  }
}
