import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'crm:isPublic';
export const REQUIRED_PERMISSION = 'crm:requiredPermission';

export interface PermissionRequirement {
  permission: string;
  /** De onde vem o evento para checar o escopo (RBAC §9.2). */
  event?: 'fromResource' | 'fromParam' | 'none';
}

/** Rota sem autenticação. Tem que ser explícito: a ausência de declaração nega o acesso. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Permissão do catálogo do RBAC exigida pela rota. A verificação completa chega no S2 (S2-04). */
export const RequirePermission = (
  permission: string,
  options: Omit<PermissionRequirement, 'permission'> = {},
) =>
  SetMetadata(REQUIRED_PERMISSION, {
    permission,
    event: options.event ?? 'none',
  } satisfies PermissionRequirement);
