import type { Batch, Inventory, Prisma } from '@prisma/client';
import { availabilityBand, currentBatch, type AvailabilityBand } from './pricing';

type Tx = Prisma.TransactionClient;

export interface DivisionAvailability {
  band: AvailabilityBand;
  batch: Batch | null;
}

export interface EventAvailability {
  divisions: Map<string, DivisionAvailability>;
  /** Alguma divisão com lote vigente e vaga? Decide entre `OPEN` e `SOLD_OUT` (PRD §5.2.1). */
  anyAvailable: boolean;
}

const used = (row: Inventory | undefined) =>
  row ? { capacity: row.capacity, used: row.reserved + row.sold } : { capacity: null, used: 0 };

/**
 * Lote vigente e faixa de disponibilidade de cada divisão, para vários eventos em três consultas. A divisão fica sem
 * vaga quando acaba o evento, a divisão ou o lote vigente; lote esgotado passa a vez ao seguinte.
 */
export async function availabilityFor(
  tx: Tx,
  eventIds: readonly string[],
  now: Date,
): Promise<Map<string, EventAvailability>> {
  const [divisions, inventory] = await Promise.all([
    tx.division.findMany({
      where: { eventId: { in: [...eventIds] }, archivedAt: null },
      select: { id: true, eventId: true, batches: true },
    }),
    tx.inventory.findMany({
      where: { eventId: { in: [...eventIds] }, scope: { in: ['EVENT', 'DIVISION', 'BATCH'] } },
    }),
  ]);
  const inv = new Map(inventory.map((r) => [`${r.scope}:${r.scopeId}`, r]));
  const result = new Map<string, EventAvailability>(
    eventIds.map((id) => [id, { divisions: new Map(), anyAvailable: false }]),
  );
  for (const d of divisions) {
    const batches = d.batches.map((b) => {
      const row = inv.get(`BATCH:${b.id}`);
      return {
        ...b,
        priceCents: Number(b.priceCents),
        remaining: row && row.capacity !== null ? row.capacity - row.reserved - row.sold : b.quantity,
        raw: b,
      };
    });
    const batch = currentBatch(batches, now);
    const band = availabilityBand(
      [
        used(inv.get(`EVENT:${d.eventId}`)),
        used(inv.get(`DIVISION:${d.id}`)),
        ...(batch ? [used(inv.get(`BATCH:${batch.id}`))] : []),
      ],
      batch !== null,
    );
    const entry = result.get(d.eventId)!;
    entry.divisions.set(d.id, { band, batch: batch?.raw ?? null });
    if (band === 'AVAILABLE' || band === 'FEW_LEFT') entry.anyAvailable = true;
  }
  return result;
}
