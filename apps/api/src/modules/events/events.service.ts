import { Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { uuidv7 } from '@crm/shared-types';
import { SPORTS, expandTemplate, findTemplate } from '@crm/sport-configurations';
import type { CreateEventRequest, EventResponse, UpdateEventRequest } from '@crm/validation';
import type { Prisma } from '@prisma/client';
import { eventFilter, type ActorContext } from '../../common/access/actor';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { TenantDb } from '../../database/tenant-db';
import type { RequestMeta } from '../identity/request-context';
import { uniqueViolation } from '../organizations/prisma-errors';
import { PublicCache } from '../public/public-cache';
import { availabilityFor } from '../pricing/availability';
import { syncInventory } from '../pricing/inventory';
import { registrationSituation, type RegistrationSituation } from '../pricing/pricing';
import {
  asJson,
  assertStructureValid,
  createCategory,
  createDivision,
  loadEvent,
  rule,
} from './structure-store';

const eventInclude = { sport: { select: { slug: true, name: true } } } satisfies Prisma.EventInclude;
type EventRow = Prisma.EventGetPayload<{ include: typeof eventInclude }>;

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function toEventResponse(row: EventRow, situation: RegistrationSituation): EventResponse {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    sport: row.sport,
    status: row.status,
    timezone: row.timezone,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt?.toISOString() ?? null,
    venue: row.venue as EventResponse['venue'],
    registrationOpensAt: row.registrationOpensAt.toISOString(),
    registrationClosesAt: row.registrationClosesAt.toISOString(),
    capacity: row.capacity,
    sportSexValues: row.sportSexValues,
    templateKey: row.templateKey,
    courtesyLimit: row.courtesyLimit,
    registrationPaused: row.registrationPaused,
    publishedAt: row.publishedAt?.toISOString() ?? null,
    situation,
    version: row.version,
    createdAt: row.createdAt.toISOString(),
  };
}

/** Prefixo dos códigos de inscrição (ex.: `MAR4K7`): letras do nome + sufixo aleatório, único na organização. */
function codePrefixFor(name: string): string {
  const letters = name
    .normalize('NFD')
    .replace(/[^A-Za-z]/g, '')
    .toUpperCase()
    .slice(0, 3)
    .padEnd(3, 'X');
  const suffix = Array.from({ length: 3 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  return letters + suffix;
}

/**
 * Eventos (PRD RF10–RF12, S3-04): criação (opcionalmente a partir de um modelo), leitura e edição com `If-Match`.
 * Publicação e pausa ficam em `PublicationService`; cancelamento (reembolso em massa) chega com pagamentos.
 */
@Injectable()
export class EventsService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly cache: PublicCache,
  ) {}

  async list(actor: ActorContext): Promise<EventResponse[]> {
    const ids = eventFilter(actor);
    const rows = await this.db.client().event.findMany({
      where: ids ? { id: { in: ids } } : {},
      include: eventInclude,
      orderBy: [{ startsAt: 'desc' }, { id: 'desc' }],
      take: 500,
    });
    return this.withSituation(rows);
  }

  private async withSituation(rows: EventRow[]): Promise<EventResponse[]> {
    const now = new Date();
    const availability = await availabilityFor(
      this.db.client(),
      rows.map((r) => r.id),
      now,
    );
    return rows.map((r) =>
      toEventResponse(r, registrationSituation(r, availability.get(r.id)?.anyAvailable ?? false, now)),
    );
  }

  async get(eventId: string): Promise<EventResponse> {
    const row = await this.db.client().event.findUnique({ where: { id: eventId }, include: eventInclude });
    if (!row) throw new ApiError('NOT_FOUND');
    return (await this.withSituation([row]))[0]!;
  }

  async create(actor: ActorContext, input: CreateEventRequest, meta: RequestMeta): Promise<EventResponse> {
    const tx = this.db.client();
    const sport = SPORTS.find((s) => s.slug === input.sportSlug);
    if (!sport) throw rule('SPORT_UNKNOWN', 'sportSlug', 'Modalidade desconhecida.');
    const template = input.templateKey ? findTemplate(input.templateKey) : undefined;
    if (input.templateKey && !template) throw rule('TEMPLATE_UNKNOWN', 'templateKey', 'Modelo desconhecido.');
    if (template && template.sport !== sport.slug) {
      throw rule('TEMPLATE_SPORT_MISMATCH', 'templateKey', 'O modelo é de outra modalidade.');
    }

    const slugRows = await tx.$queryRaw<
      { taken: boolean }[]
    >`SELECT crm_event_slug_taken(${input.slug}) AS taken`;
    if (slugRows[0]?.taken) throw rule('SLUG_TAKEN', 'slug', 'Este endereço já está em uso.');

    let codePrefix = codePrefixFor(input.name);
    for (let i = 0; i < 10 && (await tx.event.count({ where: { codePrefix } })) > 0; i++) {
      codePrefix = codePrefixFor(input.name);
    }

    const id = uuidv7();
    try {
      await tx.event.create({
        data: {
          id,
          organizationId: actor.organizationId,
          sportId: sport.id,
          slug: input.slug,
          codePrefix,
          name: input.name,
          description: input.description ?? null,
          timezone: input.timezone,
          startsAt: new Date(input.startsAt),
          endsAt: input.endsAt ? new Date(input.endsAt) : null,
          venue: input.venue,
          registrationOpensAt: new Date(input.registrationOpensAt),
          registrationClosesAt: new Date(input.registrationClosesAt),
          capacity: input.capacity ?? null,
          sportSexValues: input.sportSexValues,
          templateKey: template ? `${template.key}@${template.version}` : null,
        },
      });
    } catch (error) {
      // Corrida com outra criação do mesmo endereço: a transação já está perdida, mas o erro tem de ser claro.
      if (uniqueViolation(error) !== null) throw rule('SLUG_TAKEN', 'slug', 'Este endereço já está em uso.');
      throw error;
    }

    let divisions = 0;
    let categories = 0;
    if (template) {
      const structure = expandTemplate(template);
      const event = { id, organizationId: actor.organizationId, sportSexValues: input.sportSexValues };
      for (const [i, f] of structure.formFields.entries()) {
        await tx.formField.create({
          data: {
            id: uuidv7(),
            organizationId: actor.organizationId,
            eventId: id,
            key: f.key,
            label: f.label,
            type: f.type,
            options: asJson(f.options ?? null),
            required: f.required,
            dataClass: f.dataClass,
            purpose: f.purpose,
            usableInRules: f.usableInRules,
            sortOrder: i,
          },
        });
      }
      for (const [i, d] of structure.divisions.entries()) {
        const divisionId = await createDivision(tx, event, {
          name: d.name,
          entryType: d.entryType,
          ageReference: d.ageReference,
          eligibility: d.eligibility,
          team: d.team,
          sortOrder: i,
        });
        const division = { id: divisionId, organizationId: actor.organizationId };
        for (const [j, c] of d.categories.entries()) await createCategory(tx, division, c, j);
        await assertStructureValid(tx, event, divisionId);
        divisions++;
        categories += d.categories.length;
      }
    }

    await this.record(
      tx,
      actor,
      'events.create',
      id,
      {
        slug: input.slug,
        sport: sport.slug,
        template: template?.key ?? null,
        divisions,
        categories,
      },
      meta,
    );
    await syncInventory(tx, id);
    return this.get(id);
  }

  async update(
    actor: ActorContext,
    eventId: string,
    input: UpdateEventRequest,
    version: number,
    meta: RequestMeta,
  ): Promise<EventResponse> {
    const tx = this.db.client();
    const current = await loadEvent(tx, eventId, { forEdit: true });
    const next = {
      startsAt: input.startsAt ? new Date(input.startsAt) : current.startsAt,
      endsAt: input.endsAt === undefined ? current.endsAt : input.endsAt ? new Date(input.endsAt) : null,
      opens: input.registrationOpensAt ? new Date(input.registrationOpensAt) : current.registrationOpensAt,
      closes: input.registrationClosesAt
        ? new Date(input.registrationClosesAt)
        : current.registrationClosesAt,
    };
    // O schema confere as datas enviadas entre si; aqui conferimos contra as que ficam (o banco também confere).
    if (next.endsAt && next.endsAt < next.startsAt)
      throw rule('DATES_INVALID', 'endsAt', 'O fim vem antes do início.');
    if (next.closes <= next.opens) {
      throw rule('DATES_INVALID', 'registrationClosesAt', 'As inscrições devem fechar depois de abrir.');
    }
    if (next.closes > (next.endsAt ?? next.startsAt)) {
      throw rule('DATES_INVALID', 'registrationClosesAt', 'As inscrições devem fechar até o fim do evento.');
    }

    const data: Prisma.EventUpdateManyMutationInput = {
      version: { increment: 1 },
      ...(input.name !== undefined && { name: input.name }),
      ...(input.description !== undefined && { description: input.description }),
      ...(input.timezone !== undefined && { timezone: input.timezone }),
      ...(input.startsAt !== undefined && { startsAt: next.startsAt }),
      ...(input.endsAt !== undefined && { endsAt: next.endsAt }),
      ...(input.venue !== undefined && { venue: input.venue }),
      ...(input.registrationOpensAt !== undefined && { registrationOpensAt: next.opens }),
      ...(input.registrationClosesAt !== undefined && { registrationClosesAt: next.closes }),
      ...(input.capacity !== undefined && { capacity: input.capacity }),
      ...(input.sportSexValues !== undefined && { sportSexValues: input.sportSexValues }),
      ...(input.courtesyLimit !== undefined && { courtesyLimit: input.courtesyLimit }),
    };
    const { count } = await tx.event.updateMany({ where: { id: eventId, version }, data });
    if (count === 0) throw new ApiError('PRECONDITION_FAILED');

    if (input.sportSexValues) {
      // Os valores de sexo esportivo entram nas regras: a estrutura inteira precisa continuar válida.
      const event = { id: eventId, sportSexValues: input.sportSexValues };
      const divisions = await tx.division.findMany({
        where: { eventId, archivedAt: null },
        select: { id: true },
      });
      for (const d of divisions) await assertStructureValid(tx, event, d.id);
    }

    if (input.capacity !== undefined) await syncInventory(tx, eventId);

    const changed = Object.keys(input);
    await this.record(tx, actor, 'events.update', eventId, { changed }, meta);
    await this.cache.bustEvent(current.slug);
    return this.get(eventId);
  }

  private record(
    tx: Prisma.TransactionClient,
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
