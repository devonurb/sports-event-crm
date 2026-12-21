import { Injectable } from '@nestjs/common';
import { fromDbCents } from '@crm/shared-types';
import type {
  DocumentVersionResponse,
  PublicAvailabilityResponse,
  PublicEligibilityRequest,
  PublicEligibilityResponse,
  PublicEventResponse,
  PublicFormResponse,
  QuoteRequest,
  QuoteResponse,
} from '@crm/validation';
import type { Prisma } from '@prisma/client';
import { ApiError } from '../../common/errors/api-error';
import { PrismaService } from '../../database/prisma.service';
import { TenantDb } from '../../database/tenant-db';
import { StructureService } from '../events/structure.service';
import { availabilityFor, type EventAvailability } from '../pricing/availability';
import { toDocumentVersionResponse } from '../pricing/documents.service';
import { COUPON_MESSAGES, quote, registrationSituation, type FeePolicy } from '../pricing/pricing';
import { PublicCache } from './public-cache';

type Tx = Prisma.TransactionClient;

/** Segundos de cache (API §4): a página aguenta 30 s; vagas mudam mais rápido; versão de documento nunca muda. */
export const PUBLIC_TTL = { event: 30, availability: 5, form: 60 } as const;

type PublicStatus = PublicEventResponse['status'];

/**
 * Superfície pública do evento (API §4; S4-05; ADR-0025). Sem sessão, o slug é resolvido por uma função
 * `SECURITY DEFINER` que só devolve evento visível de organização ativa; as leituras seguintes rodam numa
 * transação **somente leitura** no contexto daquela organização (RLS continua valendo) e cada resposta
 * projeta só campos públicos. Vagas aparecem em faixas, nunca em números exatos (PRD RF13).
 */
@Injectable()
export class PublicService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly db: TenantDb,
    private readonly cache: PublicCache,
    private readonly structure: StructureService,
  ) {}

  private async resolve(slug: string): Promise<{ id: string; organizationId: string }> {
    const rows = await this.prisma.$queryRaw<{ id: string; organization_id: string }[]>`
      SELECT id, organization_id FROM crm_public_event(${slug})`;
    const row = rows[0];
    if (!row) throw new ApiError('NOT_FOUND');
    return { id: row.id, organizationId: row.organization_id };
  }

  /** Leitura pública no contexto da organização do evento, sem usuário e sem escrita. */
  private async read<T>(slug: string, work: (tx: Tx, eventId: string) => Promise<T>): Promise<T> {
    const { id, organizationId } = await this.resolve(slug);
    return this.db.run({ organizationId, userId: null }, async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return work(tx, id);
    });
  }

  event(slug: string): Promise<PublicEventResponse> {
    return this.cache.getOrLoad(`event:${slug}`, PUBLIC_TTL.event, () =>
      this.read(slug, async (tx, eventId) => {
        const now = new Date();
        const event = await tx.event.findUniqueOrThrow({
          where: { id: eventId },
          include: {
            sport: { select: { slug: true, name: true } },
            organization: {
              select: { tradeName: true, platformFeeBps: true, platformFeeFixedCents: true },
            },
          },
        });
        const [availability, divisions, documents] = await Promise.all([
          availabilityFor(tx, [eventId], now).then((m) => m.get(eventId)!),
          tx.division.findMany({
            where: { eventId, archivedAt: null },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
            select: {
              id: true,
              name: true,
              entryType: true,
              categories: {
                where: { archivedAt: null, kind: 'ENTRY' },
                orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
                select: { id: true, name: true },
              },
            },
          }),
          tx.eventDocument.findMany({
            where: { eventId, currentVersionId: { not: null } },
            orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }],
            select: { kind: true, title: true, currentVersionId: true },
          }),
        ]);
        const fee = feePolicy(event.passServiceFeeToBuyer, event.organization);
        const venue = event.venue as PublicEventResponse['venue'];
        return {
          id: event.id,
          slug: event.slug,
          name: event.name,
          description: event.description,
          sport: event.sport,
          status: event.status as PublicStatus,
          timezone: event.timezone,
          startsAt: event.startsAt.toISOString(),
          endsAt: event.endsAt?.toISOString() ?? null,
          venue: {
            name: venue.name,
            ...(venue.address !== undefined && { address: venue.address }),
            city: venue.city,
            state: venue.state,
            country: venue.country,
          },
          registrationOpensAt: event.registrationOpensAt.toISOString(),
          registrationClosesAt: event.registrationClosesAt.toISOString(),
          situation: registrationSituation(event, availability.anyAvailable, now),
          sportSexValues: event.sportSexValues,
          organization: { name: event.organization.tradeName },
          divisions: divisions.map((d) => {
            const a = availability.divisions.get(d.id);
            const batch = a?.batch ?? null;
            const price = batch ? fromDbCents(batch.priceCents) : null;
            return {
              id: d.id,
              name: d.name,
              entryType: d.entryType,
              availability: a?.band ?? 'UNAVAILABLE',
              batch:
                batch && price
                  ? {
                      name: batch.name,
                      price,
                      serviceFee: quote([{ divisionId: d.id, unitPrice: price }], { coupon: null, fee, now })
                        .serviceFee,
                      endsAt: batch.endsAt?.toISOString() ?? null,
                    }
                  : null,
              entryCategories: d.categories,
            };
          }),
          documents: documents.map((doc) => ({
            kind: doc.kind,
            title: doc.title,
            versionId: doc.currentVersionId!,
          })),
        };
      }),
    );
  }

  availability(slug: string): Promise<PublicAvailabilityResponse> {
    return this.cache.getOrLoad(`availability:${slug}`, PUBLIC_TTL.availability, () =>
      this.read(slug, async (tx, eventId) => {
        const now = new Date();
        const event = await tx.event.findUniqueOrThrow({ where: { id: eventId } });
        const availability = (await availabilityFor(tx, [eventId], now)).get(eventId)!;
        return {
          situation: registrationSituation(event, availability.anyAvailable, now),
          divisions: [...availability.divisions].map(([id, a]) => ({ id, availability: a.band })),
        };
      }),
    );
  }

  form(slug: string): Promise<PublicFormResponse> {
    return this.cache.getOrLoad(`form:${slug}`, PUBLIC_TTL.form, () =>
      this.read(slug, async (tx, eventId) => {
        const [divisions, fields] = await Promise.all([
          tx.division.findMany({
            where: { eventId, archivedAt: null },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
            select: { id: true },
          }),
          tx.formField.findMany({
            where: { eventId, archivedAt: null },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
          }),
        ]);
        return divisions.map((d) => ({
          divisionId: d.id,
          fields: fields
            .filter((f) => f.divisionId === null || f.divisionId === d.id)
            .map((f) => ({
              key: f.key,
              label: f.label,
              type: f.type,
              options: Array.isArray(f.options) ? (f.options as string[]) : null,
              required: f.required,
              dataClass: f.dataClass,
              purpose: f.purpose,
            })),
        }));
      }),
    );
  }

  /** Versão publicada de um documento; imutável, então pode ficar em cache indefinidamente. */
  async document(versionId: string): Promise<DocumentVersionResponse> {
    const rows = await this.prisma.$queryRaw<{ organization_id: string }[]>`
      SELECT organization_id FROM crm_public_document_version(${versionId}::uuid)`;
    const organizationId = rows[0]?.organization_id;
    if (!organizationId) throw new ApiError('NOT_FOUND');
    return this.db.run({ organizationId, userId: null }, async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      const version = await tx.documentVersion.findUniqueOrThrow({
        where: { id: versionId },
        include: { document: { select: { id: true, kind: true, title: true } } },
      });
      return toDocumentVersionResponse(version.document, version);
    });
  }

  /** "Em quais divisões e categorias eu caibo?" (PRD RF17). Não guarda nada do perfil informado. */
  eligibility(slug: string, input: PublicEligibilityRequest): Promise<PublicEligibilityResponse> {
    return this.read(slug, async (tx, eventId) => {
      const availability = (await availabilityFor(tx, [eventId], new Date())).get(eventId)!;
      const assessed = await this.structure.testProfile(eventId, input);
      return assessed.map((d) => ({
        id: d.id,
        name: d.name,
        eligible: d.eligible,
        available: availability.divisions.get(d.id)?.band ?? 'UNAVAILABLE',
        reasons: d.reasons,
        categories: d.categories,
      }));
    });
  }

  /**
   * Cotação calculada no servidor (PRD RF24–RF26). O preço do item é o da categoria de inscrição que o sobrescreve,
   * ou o do lote vigente. O limite de usos por pessoa do cupom é conferido no pedido (S5), quando há identidade.
   */
  quote(slug: string, input: QuoteRequest): Promise<QuoteResponse> {
    return this.read(slug, async (tx, eventId) => {
      const now = new Date();
      const event = await tx.event.findUniqueOrThrow({
        where: { id: eventId },
        include: { organization: { select: { platformFeeBps: true, platformFeeFixedCents: true } } },
      });
      const availability = (await availabilityFor(tx, [eventId], now)).get(eventId)!;
      const situation = registrationSituation(event, availability.anyAvailable, now);
      if (situation !== 'OPEN') {
        throw new ApiError('REGISTRATION_CLOSED', situationMessage(situation));
      }
      const items = await this.priceItems(tx, eventId, input.items, availability);

      const coupon = input.couponCode
        ? await tx.coupon.findFirst({ where: { eventId, code: input.couponCode } })
        : null;
      if (input.couponCode && !coupon) {
        throw new ApiError('COUPON_INVALID', COUPON_MESSAGES.INACTIVE, [
          { path: 'couponCode', code: 'INACTIVE', message: COUPON_MESSAGES.INACTIVE },
        ]);
      }
      const result = quote(
        items.map((i) => ({ divisionId: i.divisionId, unitPrice: i.unitPrice })),
        {
          coupon: coupon && {
            id: coupon.id,
            code: coupon.code,
            type: coupon.type,
            value: Number(coupon.value),
            maxUses: coupon.maxUses,
            usedCount: coupon.usedCount,
            minOrderCents: coupon.minOrderCents === null ? null : Number(coupon.minOrderCents),
            divisionIds: coupon.divisionIds,
            startsAt: coupon.startsAt,
            endsAt: coupon.endsAt,
            active: coupon.active,
          },
          fee: feePolicy(event.passServiceFeeToBuyer, event.organization),
          now,
        },
      );
      if (result.couponProblem) {
        const message = COUPON_MESSAGES[result.couponProblem];
        throw new ApiError('COUPON_INVALID', message, [
          { path: 'couponCode', code: result.couponProblem, message },
        ]);
      }
      return {
        items: result.items.map((p, idx) => ({
          divisionId: p.divisionId,
          categoryId: items[idx]!.categoryId,
          batchName: items[idx]!.batchName,
          unitPrice: p.unitPrice,
          discount: p.discount,
          serviceFee: p.serviceFee,
          total: p.total,
        })),
        subtotal: result.subtotal,
        discount: result.discount,
        serviceFee: result.serviceFee,
        total: result.total,
        coupon: coupon ? { code: coupon.code, applied: result.items.some((i) => i.couponApplied) } : null,
      };
    });
  }

  private async priceItems(
    tx: Tx,
    eventId: string,
    requested: QuoteRequest['items'],
    availability: EventAvailability,
  ) {
    const categoryIds = requested.flatMap((i) => (i.categoryId ? [i.categoryId] : []));
    const categories = categoryIds.length
      ? await tx.category.findMany({
          where: { id: { in: categoryIds }, archivedAt: null, kind: 'ENTRY', division: { eventId } },
          select: { id: true, divisionId: true, currentVersion: { select: { priceOverrideCents: true } } },
        })
      : [];
    const byId = new Map(categories.map((c) => [c.id, c]));
    return requested.map((item, idx) => {
      const a = availability.divisions.get(item.divisionId);
      if (!a) throw new ApiError('NOT_FOUND', 'Divisão não encontrada neste evento.');
      if (a.band === 'SOLD_OUT' || !a.batch) {
        throw new ApiError('SOLD_OUT', undefined, [
          { path: `items.${idx}.divisionId`, code: 'SOLD_OUT', message: 'Não há vagas nesta divisão.' },
        ]);
      }
      let unitPrice = fromDbCents(a.batch.priceCents);
      const categoryId = item.categoryId ?? null;
      if (categoryId) {
        const category = byId.get(categoryId);
        if (!category || category.divisionId !== item.divisionId) {
          throw new ApiError('VALIDATION_FAILED', undefined, [
            {
              path: `items.${idx}.categoryId`,
              code: 'CATEGORY_UNKNOWN',
              message: 'Categoria de inscrição inexistente nesta divisão.',
            },
          ]);
        }
        const override = category.currentVersion?.priceOverrideCents;
        if (override !== null && override !== undefined) unitPrice = fromDbCents(override);
      }
      return { divisionId: item.divisionId, categoryId, batchName: a.batch.name, unitPrice };
    });
  }
}

function feePolicy(
  passToBuyer: boolean,
  org: { platformFeeBps: number; platformFeeFixedCents: bigint },
): FeePolicy {
  return { passToBuyer, bps: org.platformFeeBps, fixedCents: Number(org.platformFeeFixedCents) };
}

function situationMessage(situation: string): string {
  switch (situation) {
    case 'NOT_OPEN':
      return 'As inscrições ainda não abriram.';
    case 'PAUSED':
      return 'As inscrições estão pausadas.';
    case 'SOLD_OUT':
      return 'Não há mais vagas.';
    default:
      return 'As inscrições estão encerradas.';
  }
}
