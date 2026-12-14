import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { from, lastValueFrom, type Observable } from 'rxjs';
import { TenantDb, type TenantScope } from './tenant-db';

/** Propriedade preenchida pelo TenantGuard (S2-04) depois de validar a membership. */
export interface RequestWithTenant {
  tenant?: TenantScope;
}

/**
 * Envolve o handler numa transação com o contexto da organização quando a requisição tem tenant.
 * Rotas sem tenant (públicas, login) seguem sem transação; nelas a RLS não mostra dados de organização.
 */
@Injectable()
export class TenantTransactionInterceptor implements NestInterceptor {
  constructor(private readonly tenantDb: TenantDb) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const tenant = context.switchToHttp().getRequest<RequestWithTenant>().tenant;
    if (!tenant) return next.handle();
    return from(this.tenantDb.run(tenant, () => lastValueFrom(next.handle(), { defaultValue: undefined })));
  }
}
