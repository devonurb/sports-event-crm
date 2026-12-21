import { uuidv7 } from '@crm/shared-types';
import type { InventoryScope, Prisma } from '@prisma/client';
import { ApiError } from '../../common/errors/api-error';

type Tx = Prisma.TransactionClient;

interface Wanted {
  scope: InventoryScope;
  scopeId: string;
  capacity: number | null;
  label: string;
}

/**
 * Inventário (DATABASE §5.1): uma linha por evento, divisão, categoria e lote, com a capacidade declarada
 * (`null` = sem limite). Reservas e vendas (S5) mexem em `reserved`/`sold`; aqui só a capacidade muda.
 * Baixar a capacidade abaixo do que já está reservado ou vendido é recusado antes do CHECK do banco.
 */
export async function syncInventory(tx: Tx, eventId: string): Promise<void> {
  const event = await tx.event.findUniqueOrThrow({
    where: { id: eventId },
    select: {
      organizationId: true,
      capacity: true,
      divisions: {
        where: { archivedAt: null },
        select: {
          id: true,
          name: true,
          capacity: true,
          batches: { select: { id: true, name: true, quantity: true } },
          categories: {
            where: { archivedAt: null },
            select: { id: true, name: true, currentVersion: { select: { capacity: true } } },
          },
        },
      },
    },
  });

  const wanted: Wanted[] = [
    { scope: 'EVENT', scopeId: eventId, capacity: event.capacity, label: 'o evento' },
  ];
  for (const d of event.divisions) {
    wanted.push({ scope: 'DIVISION', scopeId: d.id, capacity: d.capacity, label: `a divisão ${d.name}` });
    for (const c of d.categories) {
      wanted.push({
        scope: 'CATEGORY',
        scopeId: c.id,
        capacity: c.currentVersion?.capacity ?? null,
        label: `a categoria ${c.name}`,
      });
    }
    for (const b of d.batches) {
      wanted.push({ scope: 'BATCH', scopeId: b.id, capacity: b.quantity, label: `o lote ${b.name}` });
    }
  }

  const existing = new Map(
    (await tx.inventory.findMany({ where: { eventId } })).map((r) => [`${r.scope}:${r.scopeId}`, r]),
  );
  const missing: Prisma.InventoryCreateManyInput[] = [];
  for (const w of wanted) {
    const row = existing.get(`${w.scope}:${w.scopeId}`);
    if (!row) {
      missing.push({
        id: uuidv7(),
        organizationId: event.organizationId,
        eventId,
        scope: w.scope,
        scopeId: w.scopeId,
        capacity: w.capacity,
      });
      continue;
    }
    if (row.capacity === w.capacity) continue;
    const used = row.reserved + row.sold;
    if (w.capacity !== null && w.capacity < used) {
      const message = `Já há ${used} vaga(s) reservada(s) ou vendida(s) para ${w.label}: a capacidade não pode ser menor.`;
      throw new ApiError('BUSINESS_RULE', message, [
        { path: 'capacity', code: 'CAPACITY_BELOW_USED', message },
      ]);
    }
    await tx.inventory.update({ where: { id: row.id }, data: { capacity: w.capacity } });
  }
  if (missing.length > 0) await tx.inventory.createMany({ data: missing });
}

/** Saldo usado por escopo (`reserved + sold`), para lotes vigentes e faixas de disponibilidade. */
export async function inventoryOf(tx: Tx, eventId: string) {
  const rows = await tx.inventory.findMany({ where: { eventId } });
  return new Map(rows.map((r) => [`${r.scope}:${r.scopeId}`, r]));
}
export type InventoryMap = Awaited<ReturnType<typeof inventoryOf>>;

export const remainingOf = (inv: InventoryMap, scope: InventoryScope, id: string): number | null => {
  const row = inv.get(`${scope}:${id}`);
  if (!row || row.capacity === null) return null;
  return row.capacity - row.reserved - row.sold;
};
