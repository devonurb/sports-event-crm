import { Injectable } from '@nestjs/common';
import { fromDbCents, uuidv7 } from '@crm/shared-types';
import type {
  BatchResponse,
  CouponResponse,
  CreateBatchRequest,
  CreateCouponRequest,
  UpdateBatchRequest,
  UpdateCouponRequest,
} from '@crm/validation';
import type { Batch, Coupon, Prisma } from '@prisma/client';
import type { ActorContext } from '../../common/access/actor';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { TenantDb } from '../../database/tenant-db';
import { loadDivision, loadEvent, rule } from '../events/structure-store';
import type { RequestMeta } from '../identity/request-context';
import { PublicCache } from '../public/public-cache';
import { availabilityFor } from './availability';
import { inventoryOf, syncInventory } from './inventory';

type Tx = Prisma.TransactionClient;

const iso = (d: Date | null) => d?.toISOString() ?? null;
const date = (v: string | null | undefined) =>
  v === undefined ? undefined : v === null ? null : new Date(v);

/** Fotografia para a auditoria (PRD RF28): valores antes e depois, sem números de venda. */
const batchSnapshot = (b: Batch) => ({
  name: b.name,
  priceCents: Number(b.priceCents),
  startsAt: iso(b.startsAt),
  endsAt: iso(b.endsAt),
  quantity: b.quantity,
  sortOrder: b.sortOrder,
  active: b.active,
});

const couponSnapshot = (c: Coupon) => ({
  code: c.code,
  type: c.type,
  value: Number(c.value),
  maxUses: c.maxUses,
  maxUsesPerPerson: c.maxUsesPerPerson,
  minOrderCents: c.minOrderCents === null ? null : Number(c.minOrderCents),
  divisionIds: c.divisionIds,
  startsAt: iso(c.startsAt),
  endsAt: iso(c.endsAt),
  active: c.active,
});

export function toCouponResponse(c: Coupon): CouponResponse {
  return {
    id: c.id,
    code: c.code,
    type: c.type,
    value: Number(c.value),
    maxUses: c.maxUses,
    maxUsesPerPerson: c.maxUsesPerPerson,
    usedCount: c.usedCount,
    minOrder: c.minOrderCents === null ? null : fromDbCents(c.minOrderCents),
    divisionIds: c.divisionIds,
    startsAt: iso(c.startsAt),
    endsAt: iso(c.endsAt),
    active: c.active,
    version: c.version,
  };
}

/** Lotes por divisão (PRD RF24) e cupons por evento (RF26). Toda mudança é auditada com antes e depois (RF28). */
@Injectable()
export class PricingService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly cache: PublicCache,
  ) {}

  // Lotes.

  async listBatches(eventId: string, divisionId: string): Promise<BatchResponse[]> {
    const tx = this.db.client();
    await loadEvent(tx, eventId);
    await loadDivision(tx, eventId, divisionId);
    return this.batchesOf(tx, eventId, divisionId);
  }

  private async batchesOf(tx: Tx, eventId: string, divisionId: string): Promise<BatchResponse[]> {
    const [batches, inv, availability] = await Promise.all([
      tx.batch.findMany({ where: { divisionId }, orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }] }),
      inventoryOf(tx, eventId),
      availabilityFor(tx, [eventId], new Date()),
    ]);
    const current = availability.get(eventId)?.divisions.get(divisionId)?.batch?.id ?? null;
    return batches.map((b) => {
      const row = inv.get(`BATCH:${b.id}`);
      return {
        id: b.id,
        divisionId: b.divisionId,
        name: b.name,
        price: fromDbCents(b.priceCents),
        startsAt: iso(b.startsAt),
        endsAt: iso(b.endsAt),
        quantity: b.quantity,
        sold: row?.sold ?? 0,
        reserved: row?.reserved ?? 0,
        sortOrder: b.sortOrder,
        active: b.active,
        current: b.id === current,
        version: b.version,
      };
    });
  }

  private async batchResponse(tx: Tx, eventId: string, divisionId: string, batchId: string) {
    return (await this.batchesOf(tx, eventId, divisionId)).find((b) => b.id === batchId)!;
  }

  private async assertBatchNameFree(tx: Tx, divisionId: string, name: string, exceptId?: string) {
    const taken = await tx.batch.findFirst({
      where: {
        divisionId,
        name: { equals: name, mode: 'insensitive' },
        NOT: exceptId ? { id: exceptId } : undefined,
      },
      select: { id: true },
    });
    if (taken) throw rule('NAME_TAKEN', 'name', 'Já existe um lote com este nome nesta divisão.');
  }

  async createBatch(
    actor: ActorContext,
    eventId: string,
    divisionId: string,
    input: CreateBatchRequest,
    meta: RequestMeta,
  ): Promise<BatchResponse> {
    const tx = this.db.client();
    await this.cache.bustEvent((await loadEvent(tx, eventId, { forEdit: true })).slug);
    await loadDivision(tx, eventId, divisionId);
    await this.assertBatchNameFree(tx, divisionId, input.name);
    const id = uuidv7();
    const row = await tx.batch.create({
      data: {
        id,
        organizationId: actor.organizationId,
        divisionId,
        name: input.name,
        priceCents: BigInt(input.price.amount),
        startsAt: date(input.startsAt) ?? null,
        endsAt: date(input.endsAt) ?? null,
        quantity: input.quantity ?? null,
        sortOrder: input.sortOrder ?? (await tx.batch.count({ where: { divisionId } })),
        active: input.active ?? true,
      },
    });
    await syncInventory(tx, eventId);
    await this.record(
      tx,
      actor,
      'batches.create',
      'batch',
      id,
      { eventId, divisionId, after: batchSnapshot(row) },
      meta,
    );
    return this.batchResponse(tx, eventId, divisionId, id);
  }

  async updateBatch(
    actor: ActorContext,
    eventId: string,
    divisionId: string,
    batchId: string,
    input: UpdateBatchRequest,
    version: number,
    meta: RequestMeta,
  ): Promise<BatchResponse> {
    const tx = this.db.client();
    await this.cache.bustEvent((await loadEvent(tx, eventId, { forEdit: true })).slug);
    const before = await this.loadBatch(tx, divisionId, batchId);
    if (before.version !== version) throw new ApiError('PRECONDITION_FAILED');
    if (input.name !== undefined) await this.assertBatchNameFree(tx, divisionId, input.name, batchId);
    const startsAt = input.startsAt !== undefined ? date(input.startsAt)! : before.startsAt;
    const endsAt = input.endsAt !== undefined ? date(input.endsAt)! : before.endsAt;
    if (startsAt && endsAt && endsAt <= startsAt)
      throw rule('PERIOD_INVALID', 'endsAt', 'O fim deve ser depois do início.');

    const { count } = await tx.batch.updateMany({
      where: { id: batchId, version },
      data: {
        version: { increment: 1 },
        ...(input.name !== undefined && { name: input.name }),
        ...(input.price !== undefined && { priceCents: BigInt(input.price.amount) }),
        ...(input.startsAt !== undefined && { startsAt }),
        ...(input.endsAt !== undefined && { endsAt }),
        ...(input.quantity !== undefined && { quantity: input.quantity }),
        ...(input.sortOrder !== undefined && { sortOrder: input.sortOrder }),
        ...(input.active !== undefined && { active: input.active }),
      },
    });
    if (count === 0) throw new ApiError('PRECONDITION_FAILED');
    await syncInventory(tx, eventId);
    const after = await tx.batch.findUniqueOrThrow({ where: { id: batchId } });
    await this.record(
      tx,
      actor,
      'batches.update',
      'batch',
      batchId,
      {
        eventId,
        divisionId,
        before: batchSnapshot(before),
        after: batchSnapshot(after),
      },
      meta,
    );
    return this.batchResponse(tx, eventId, divisionId, batchId);
  }

  /** Lote com venda não é excluído, só desativado (API §5.3). */
  async deleteBatch(
    actor: ActorContext,
    eventId: string,
    divisionId: string,
    batchId: string,
    version: number,
    meta: RequestMeta,
  ): Promise<void> {
    const tx = this.db.client();
    await this.cache.bustEvent((await loadEvent(tx, eventId, { forEdit: true })).slug);
    const before = await this.loadBatch(tx, divisionId, batchId);
    if (before.version !== version) throw new ApiError('PRECONDITION_FAILED');
    const inv = await tx.inventory.findUnique({
      where: { scope_scopeId: { scope: 'BATCH', scopeId: batchId } },
    });
    const used =
      (await tx.orderItem.count({ where: { batchId }, take: 1 })) > 0 || (inv && inv.reserved + inv.sold > 0);
    if (used) throw rule('BATCH_IN_USE', 'batchId', 'O lote já tem vendas: desative-o em vez de excluir.');
    if (inv) await tx.inventory.delete({ where: { id: inv.id } });
    await tx.batch.delete({ where: { id: batchId } });
    await this.record(
      tx,
      actor,
      'batches.delete',
      'batch',
      batchId,
      { eventId, divisionId, before: batchSnapshot(before) },
      meta,
    );
  }

  private async loadBatch(tx: Tx, divisionId: string, batchId: string): Promise<Batch> {
    const batch = await tx.batch.findFirst({ where: { id: batchId, divisionId } });
    if (!batch) throw new ApiError('NOT_FOUND');
    return batch;
  }

  // Cupons.

  async listCoupons(eventId: string): Promise<CouponResponse[]> {
    const tx = this.db.client();
    await loadEvent(tx, eventId);
    const rows = await tx.coupon.findMany({ where: { eventId }, orderBy: { createdAt: 'desc' } });
    return rows.map(toCouponResponse);
  }

  private async assertDivisions(tx: Tx, eventId: string, ids: readonly string[] | undefined) {
    if (!ids?.length) return;
    const found = await tx.division.count({ where: { eventId, id: { in: [...ids] }, archivedAt: null } });
    if (found !== new Set(ids).size)
      throw rule('DIVISION_UNKNOWN', 'divisionIds', 'Divisão não encontrada neste evento.');
  }

  async createCoupon(
    actor: ActorContext,
    eventId: string,
    input: CreateCouponRequest,
    meta: RequestMeta,
  ): Promise<CouponResponse> {
    const tx = this.db.client();
    await loadEvent(tx, eventId, { forEdit: true });
    await this.assertDivisions(tx, eventId, input.divisionIds);
    if (await tx.coupon.findFirst({ where: { eventId, code: input.code }, select: { id: true } })) {
      throw rule('CODE_TAKEN', 'code', 'Já existe um cupom com este código no evento.');
    }
    const row = await tx.coupon.create({
      data: {
        id: uuidv7(),
        organizationId: actor.organizationId,
        eventId,
        code: input.code,
        type: input.type,
        value: BigInt(input.value),
        maxUses: input.maxUses ?? null,
        maxUsesPerPerson: input.maxUsesPerPerson ?? null,
        minOrderCents: input.minOrder ? BigInt(input.minOrder.amount) : null,
        divisionIds: input.divisionIds ?? [],
        startsAt: date(input.startsAt) ?? null,
        endsAt: date(input.endsAt) ?? null,
        active: input.active ?? true,
      },
    });
    await this.record(
      tx,
      actor,
      'coupons.create',
      'coupon',
      row.id,
      { eventId, after: couponSnapshot(row) },
      meta,
    );
    return toCouponResponse(row);
  }

  async updateCoupon(
    actor: ActorContext,
    eventId: string,
    couponId: string,
    input: UpdateCouponRequest,
    version: number,
    meta: RequestMeta,
  ): Promise<CouponResponse> {
    const tx = this.db.client();
    await loadEvent(tx, eventId, { forEdit: true });
    const before = await tx.coupon.findFirst({ where: { id: couponId, eventId } });
    if (!before) throw new ApiError('NOT_FOUND');
    if (before.version !== version) throw new ApiError('PRECONDITION_FAILED');
    await this.assertDivisions(tx, eventId, input.divisionIds);
    if (before.type === 'PERCENT' && input.value !== undefined && input.value > 10_000) {
      throw rule('PERCENT_TOO_HIGH', 'value', 'Percentual até 100% (10000 pontos-base).');
    }
    const startsAt = input.startsAt !== undefined ? date(input.startsAt)! : before.startsAt;
    const endsAt = input.endsAt !== undefined ? date(input.endsAt)! : before.endsAt;
    if (startsAt && endsAt && endsAt <= startsAt)
      throw rule('PERIOD_INVALID', 'endsAt', 'O fim deve ser depois do início.');
    if (input.maxUses != null && input.maxUses < before.usedCount) {
      throw rule('MAX_USES_BELOW_USED', 'maxUses', `O cupom já foi usado ${before.usedCount} vez(es).`);
    }

    const { count } = await tx.coupon.updateMany({
      where: { id: couponId, version },
      data: {
        version: { increment: 1 },
        ...(input.value !== undefined && { value: BigInt(input.value) }),
        ...(input.maxUses !== undefined && { maxUses: input.maxUses }),
        ...(input.maxUsesPerPerson !== undefined && { maxUsesPerPerson: input.maxUsesPerPerson }),
        ...(input.minOrder !== undefined && {
          minOrderCents: input.minOrder ? BigInt(input.minOrder.amount) : null,
        }),
        ...(input.divisionIds !== undefined && { divisionIds: input.divisionIds }),
        ...(input.startsAt !== undefined && { startsAt }),
        ...(input.endsAt !== undefined && { endsAt }),
        ...(input.active !== undefined && { active: input.active }),
      },
    });
    if (count === 0) throw new ApiError('PRECONDITION_FAILED');
    const after = await tx.coupon.findUniqueOrThrow({ where: { id: couponId } });
    await this.record(
      tx,
      actor,
      'coupons.update',
      'coupon',
      couponId,
      {
        eventId,
        before: couponSnapshot(before),
        after: couponSnapshot(after),
      },
      meta,
    );
    return toCouponResponse(after);
  }

  private record(
    tx: Tx,
    actor: ActorContext,
    action: string,
    entityType: string,
    entityId: string,
    metadata: Record<string, unknown>,
    meta: RequestMeta,
  ): Promise<void> {
    return this.audit.record(tx, {
      organizationId: actor.organizationId,
      action,
      actorType: 'USER',
      actorId: actor.userId,
      entityType,
      entityId,
      metadata,
      ip: meta.ip,
      requestId: meta.requestId,
    });
  }
}
