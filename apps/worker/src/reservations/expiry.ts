import type pg from 'pg';
import type { Logger } from 'pino';

export const EXPIRY_BATCH = 200;

/**
 * Expiração de reservas (DATABASE §5.3; S5-06). A função `crm_expire_orders` do banco pega lotes de pedidos
 * vencidos com `FOR UPDATE SKIP LOCKED` e devolve as vagas na ordem global de travamento; várias instâncias do
 * worker podem rodar ao mesmo tempo sem pegar o mesmo pedido. Cada lote é uma transação.
 */
export class ReservationExpiry {
  constructor(
    private readonly pool: pg.Pool,
    private readonly logger: Logger,
  ) {}

  /** Expira até `maxBatches` lotes; devolve quantos pedidos expirou. */
  async runOnce(maxBatches = 10): Promise<number> {
    let total = 0;
    for (let i = 0; i < maxBatches; i++) {
      const { rows } = await this.pool.query<{ n: number }>('SELECT crm_expire_orders($1) AS n', [
        EXPIRY_BATCH,
      ]);
      const n = rows[0]?.n ?? 0;
      total += n;
      if (n < EXPIRY_BATCH) break;
    }
    if (total > 0) this.logger.info({ expired: total }, 'pedidos expirados');
    return total;
  }
}
