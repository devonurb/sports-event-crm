import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { ENV, type Env } from '../config/env';

/**
 * Cliente conectado com o papel de login da aplicação (membro de `app_user`, sem BYPASSRLS).
 * Consultas a tabelas de tenant devem passar por `TenantDb`: fora de um contexto de organização,
 * a RLS devolve zero linhas (DATABASE §8.2).
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  constructor(@Inject(ENV) env: Env) {
    super({ datasourceUrl: env.APP_DATABASE_URL });
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
