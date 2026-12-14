import { Injectable } from '@nestjs/common';
import { isUuid } from '@crm/shared-types';
import type { Prisma } from '@prisma/client';
import { AsyncLocalStorage } from 'node:async_hooks';
import { PrismaService } from './prisma.service';

export interface TenantScope {
  /** Organização ativa, resolvida no servidor a partir da membership (nunca do corpo da requisição). */
  organizationId: string | null;
  userId: string | null;
}

interface TenantStore extends TenantScope {
  tx: Prisma.TransactionClient;
}

const storage = new AsyncLocalStorage<TenantStore>();

/**
 * Executa trabalho de banco dentro de uma transação com o contexto da organização (DATABASE §8.1):
 *
 *   SELECT set_config('app.organization_id', $1, true)   -- true = local à transação
 *
 * O contexto some no fim da transação, então uma conexão devolvida ao pool nunca carrega o tenant
 * de outra requisição. Repositórios usam `TenantDb.client()` para pegar a transação corrente.
 */
@Injectable()
export class TenantDb {
  constructor(private readonly prisma: PrismaService) {}

  async run<T>(scope: TenantScope, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    for (const id of [scope.organizationId, scope.userId]) {
      if (id !== null && !isUuid(id)) throw new TypeError('contexto de tenant com identificador inválido');
    }
    if (storage.getStore()) throw new Error('TenantDb.run aninhado: use a transação corrente');

    return this.prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`
          SELECT set_config('app.organization_id', ${scope.organizationId ?? ''}, true),
                 set_config('app.user_id', ${scope.userId ?? ''}, true)`;
        return storage.run({ ...scope, tx }, () => work(tx));
      },
      { timeout: 15_000, maxWait: 5_000 },
    );
  }

  /** Transação da requisição corrente. Falha se chamada fora de `run`, para não consultar sem contexto. */
  client(): Prisma.TransactionClient {
    const store = storage.getStore();
    if (!store) throw new Error('Acesso a dados de tenant fora de TenantDb.run');
    return store.tx;
  }

  scope(): TenantScope | undefined {
    const store = storage.getStore();
    return store ? { organizationId: store.organizationId, userId: store.userId } : undefined;
  }
}
