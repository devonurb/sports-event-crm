import { CanActivate, ExecutionContext, Injectable, Logger } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiError } from '../errors/api-error';
import { IS_PUBLIC, REQUIRED_PERMISSION, type PermissionRequirement } from './access.decorators';

/**
 * Guard global "negado por padrão" (RBAC §1.1).
 * - `@Public()` passa.
 * - `@RequirePermission()` exige sessão; enquanto a autenticação (S1) e o RBAC (S2) não existem, nega sempre.
 * - Sem nenhuma declaração: nega e registra erro, porque é uma rota esquecida.
 */
@Injectable()
export class AccessGuard implements CanActivate {
  private readonly logger = new Logger(AccessGuard.name);

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const requirement = this.reflector.getAllAndOverride<PermissionRequirement>(REQUIRED_PERMISSION, targets);
    if (!requirement) {
      this.logger.error(
        { handler: `${context.getClass().name}.${context.getHandler().name}` },
        'Rota sem @Public ou @RequirePermission: acesso negado',
      );
      throw new ApiError('FORBIDDEN');
    }
    throw new ApiError('UNAUTHENTICATED');
  }
}
