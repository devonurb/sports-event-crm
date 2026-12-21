import { Injectable } from '@nestjs/common';
import type { EventResponse, PublicationCheckResponse } from '@crm/validation';
import type { Prisma } from '@prisma/client';
import type { ActorContext } from '../../common/access/actor';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { TenantDb } from '../../database/tenant-db';
import type { RequestMeta } from '../identity/request-context';
import { PublicCache } from '../public/public-cache';
import { EventsService } from './events.service';
import { loadEvent, rule } from './structure-store';

type Tx = Prisma.TransactionClient;

/** Documentos sem os quais o evento não publica (PRD RF14, RF67). */
const REQUIRED_DOCUMENTS = [
  { kind: 'REGULATION', code: 'MISSING_REGULATION', message: 'Publique o regulamento do evento.' },
  {
    kind: 'LIABILITY_WAIVER',
    code: 'MISSING_LIABILITY_WAIVER',
    message: 'Publique o termo de responsabilidade.',
  },
  { kind: 'PRIVACY_POLICY', code: 'MISSING_PRIVACY_POLICY', message: 'Publique o aviso de privacidade.' },
] as const;

/**
 * Publicação, pausa e retomada (PRD RF14, §5.2.1; S4-04). A situação das inscrições (aberta, esgotada…)
 * é calculada a cada leitura, não gravada.
 */
@Injectable()
export class PublicationService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly events: EventsService,
    private readonly cache: PublicCache,
  ) {}

  async check(eventId: string): Promise<PublicationCheckResponse> {
    const tx = this.db.client();
    const event = await loadEvent(tx, eventId);
    const missing = await this.missing(tx, event, new Date());
    return { ready: missing.length === 0, missing };
  }

  private async missing(
    tx: Tx,
    event: { id: string; status: string; registrationClosesAt: Date },
    now: Date,
  ): Promise<PublicationCheckResponse['missing']> {
    const missing: PublicationCheckResponse['missing'] = [];
    if (event.status !== 'DRAFT') {
      missing.push({ code: 'NOT_DRAFT', message: 'Só um rascunho pode ser publicado.' });
    }
    const divisions = await tx.division.count({ where: { eventId: event.id, archivedAt: null } });
    if (divisions === 0) {
      missing.push({ code: 'MISSING_DIVISION', message: 'Crie ao menos uma divisão.' });
    } else {
      const priced = await tx.batch.count({
        where: {
          active: true,
          division: { eventId: event.id, archivedAt: null },
          OR: [{ endsAt: null }, { endsAt: { gt: now } }],
        },
      });
      if (priced === 0) {
        missing.push({
          code: 'MISSING_BATCH',
          message: 'Crie ao menos um lote ativo (preço zero vale como gratuito).',
        });
      }
    }
    const docs = await tx.eventDocument.findMany({
      where: { eventId: event.id, currentVersionId: { not: null } },
      select: { kind: true },
    });
    const kinds = new Set(docs.map((d) => d.kind));
    for (const req of REQUIRED_DOCUMENTS) {
      if (!kinds.has(req.kind)) missing.push({ code: req.code, message: req.message });
    }
    if (event.registrationClosesAt <= now) {
      missing.push({
        code: 'REGISTRATION_ENDED',
        message: 'O fim das inscrições já passou: ajuste as datas.',
      });
    }
    return missing;
  }

  async publish(
    actor: ActorContext,
    eventId: string,
    version: number,
    meta: RequestMeta,
  ): Promise<EventResponse> {
    const tx = this.db.client();
    const event = await loadEvent(tx, eventId, { forEdit: true });
    if (event.version !== version) throw new ApiError('PRECONDITION_FAILED');
    const now = new Date();
    const missing = await this.missing(tx, event, now);
    if (missing.length > 0) {
      throw new ApiError(
        'BUSINESS_RULE',
        'O evento ainda não pode ser publicado.',
        missing.map((m) => ({ path: 'event', code: m.code, message: m.message })),
      );
    }
    const { count } = await tx.event.updateMany({
      where: { id: eventId, version, status: 'DRAFT' },
      data: { status: 'PUBLISHED', publishedAt: now, version: { increment: 1 } },
    });
    if (count === 0) throw new ApiError('PRECONDITION_FAILED');
    await this.record(tx, actor, 'events.publish', eventId, {}, meta);
    await this.cache.bustEvent(event.slug);
    return this.events.get(eventId);
  }

  /** Pausa ou retoma as inscrições de um evento publicado (PRD §5.2.1). Sem efeito em pedidos já pagos. */
  async setPaused(
    actor: ActorContext,
    eventId: string,
    paused: boolean,
    version: number,
    meta: RequestMeta,
  ): Promise<EventResponse> {
    const tx = this.db.client();
    const event = await loadEvent(tx, eventId, { forEdit: true });
    if (event.version !== version) throw new ApiError('PRECONDITION_FAILED');
    if (event.status !== 'PUBLISHED') {
      throw rule('NOT_PUBLISHED', 'eventId', 'Só um evento publicado tem inscrições para pausar ou retomar.');
    }
    if (event.registrationPaused === paused) {
      throw rule(
        paused ? 'ALREADY_PAUSED' : 'NOT_PAUSED',
        'eventId',
        paused ? 'As inscrições já estão pausadas.' : 'As inscrições não estão pausadas.',
      );
    }
    const { count } = await tx.event.updateMany({
      where: { id: eventId, version },
      data: { registrationPaused: paused, version: { increment: 1 } },
    });
    if (count === 0) throw new ApiError('PRECONDITION_FAILED');
    await this.record(tx, actor, paused ? 'events.pause' : 'events.resume', eventId, {}, meta);
    await this.cache.bustEvent(event.slug);
    return this.events.get(eventId);
  }

  private record(
    tx: Tx,
    actor: ActorContext,
    action: string,
    eventId: string,
    metadata: Record<string, unknown>,
    meta: RequestMeta,
  ): Promise<void> {
    return this.audit.record(tx, {
      organizationId: actor.organizationId,
      action,
      actorType: 'USER',
      actorId: actor.userId,
      entityType: 'event',
      entityId: eventId,
      metadata,
      ip: meta.ip,
      requestId: meta.requestId,
    });
  }
}
