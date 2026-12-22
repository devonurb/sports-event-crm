import { uuidv7 } from '@crm/shared-types';
import type { InventoryScope, Prisma } from '@prisma/client';
import { ApiError } from '../../common/errors/api-error';

type Tx = Prisma.TransactionClient;

/** Ordem global de travamento (DATABASE §5.2): a mesma em reservar, converter, liberar e expirar. */
const RANK: Record<InventoryScope, number> = { EVENT: 0, DIVISION: 1, CATEGORY: 2, BATCH: 3 };

export interface Want {
  scope: InventoryScope;
  scopeId: string;
  quantity: number;
  /** Onde apontar o erro de falta de vaga. */
  path: string;
}

export const byLockOrder = <T extends { scope: InventoryScope; scopeId: string }>(a: T, b: T) =>
  RANK[a.scope] - RANK[b.scope] || (a.scopeId < b.scopeId ? -1 : a.scopeId > b.scopeId ? 1 : 0);

/**
 * Reserva vagas com `UPDATE` condicional (DATABASE §5.2), na ordem global. Nenhuma linha atualizada = sem vaga:
 * `409 SOLD_OUT` e a transação inteira volta. O `CHECK` do banco é a última barreira.
 */
export async function reserve(tx: Tx, eventId: string, wants: readonly Want[]): Promise<Map<string, string>> {
  const merged = new Map<string, Want>();
  for (const w of wants) {
    const key = `${w.scope}:${w.scopeId}`;
    const prev = merged.get(key);
    merged.set(key, prev ? { ...prev, quantity: prev.quantity + w.quantity } : { ...w });
  }
  const ids = new Map<string, string>();
  for (const w of [...merged.values()].sort(byLockOrder)) {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      UPDATE inventory
         SET reserved = reserved + ${w.quantity}
       WHERE event_id = ${eventId}::uuid AND scope = ${w.scope}::"InventoryScope" AND scope_id = ${w.scopeId}::uuid
         AND (capacity IS NULL OR reserved + sold + ${w.quantity} <= capacity)
      RETURNING id`;
    if (rows.length === 0) {
      throw new ApiError('SOLD_OUT', 'Não há vagas suficientes para este pedido.', [
        { path: w.path, code: 'SOLD_OUT', message: soldOutMessage(w.scope) },
      ]);
    }
    ids.set(`${w.scope}:${w.scopeId}`, rows[0]!.id);
  }
  return ids;
}

export function soldOutMessage(scope: InventoryScope): string {
  switch (scope) {
    case 'EVENT':
      return 'O evento esgotou.';
    case 'DIVISION':
      return 'Esta divisão esgotou.';
    case 'CATEGORY':
      return 'Esta categoria esgotou.';
    default:
      return 'O lote esgotou.';
  }
}

/** Grava as reservas do pedido (uma por linha de inventário). */
export async function recordReservations(
  tx: Tx,
  input: {
    organizationId: string;
    orderId: string;
    expiresAt: Date;
    rows: readonly { inventoryId: string; quantity: number }[];
  },
): Promise<void> {
  await tx.reservation.createMany({
    data: input.rows.map((r) => ({
      id: uuidv7(),
      organizationId: input.organizationId,
      orderId: input.orderId,
      inventoryId: r.inventoryId,
      quantity: r.quantity,
      expiresAt: input.expiresAt,
    })),
  });
}

/**
 * Converte as reservas ativas do pedido em venda (DATABASE §5.3): `reserved -= q, sold += q`. Só quem muda a
 * reserva de `ACTIVE` mexe no inventário, então expiração e confirmação concorrentes não contam duas vezes.
 * Devolve quantas reservas não estavam mais ativas (pagamento depois da expiração, tratado no S6).
 */
export async function convertReservations(tx: Tx, orderId: string): Promise<number> {
  const reservations = await tx.reservation.findMany({
    where: { orderId },
    include: { inventory: { select: { scope: true, scopeId: true } } },
  });
  let missed = 0;
  for (const r of reservations
    .map((r) => ({ ...r, scope: r.inventory.scope, scopeId: r.inventory.scopeId }))
    .sort(byLockOrder)) {
    const changed = await tx.reservation.updateMany({
      where: { id: r.id, status: 'ACTIVE' },
      data: { status: 'CONVERTED', resolvedAt: new Date() },
    });
    if (changed.count === 0) {
      missed++;
      continue;
    }
    await tx.$executeRaw`
      UPDATE inventory SET reserved = reserved - ${r.quantity}, sold = sold + ${r.quantity}
       WHERE id = ${r.inventoryId}::uuid`;
  }
  return missed;
}
