import { SetMetadata, applyDecorators } from '@nestjs/common';

export const IS_PUBLIC = 'crm:isPublic';
export const AUTHENTICATED = 'crm:authenticated';
export const STEP_UP = 'crm:stepUp';
export const REQUIRED_PERMISSION = 'crm:requiredPermission';
export const SKIP_CSRF = 'crm:skipCsrf';

export interface PermissionRequirement {
  permission: string;
  /** De onde vem o evento para checar o escopo (RBAC §9.2). */
  event?: 'fromResource' | 'fromParam' | 'none';
}

export interface AuthenticatedOptions {
  /** Aceita sessão parcial (senha conferida, falta o MFA): só verificação de MFA e logout. */
  allowPartial?: boolean;
}

/** Rota sem autenticação. Tem que ser explícito: a ausência de declaração nega o acesso. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Exige sessão de equipe válida, sem permissão específica (rotas da própria conta). */
export const Authenticated = (options: AuthenticatedOptions = {}) =>
  SetMetadata(AUTHENTICATED, { allowPartial: options.allowPartial ?? false });

/**
 * Ação sensível: exige MFA ativo e verificado nos últimos 10 minutos (RBAC §6).
 * Sem MFA configurado → `403 MFA_REQUIRED`; verificação antiga → `401 STEP_UP_REQUIRED`.
 */
export const StepUp = () => applyDecorators(Authenticated(), SetMetadata(STEP_UP, true));

/** Permissão do catálogo do RBAC exigida pela rota. A verificação completa chega no S2 (S2-04). */
export const RequirePermission = (
  permission: string,
  options: Omit<PermissionRequirement, 'permission'> = {},
) =>
  SetMetadata(REQUIRED_PERMISSION, {
    permission,
    event: options.event ?? 'none',
  } satisfies PermissionRequirement);

/**
 * Dispensa o CSRF. Só para rotas chamadas por servidores, sem cookie de sessão (webhooks com assinatura).
 * Revisão obrigatória: usar isto em rota do painel abre CSRF.
 */
export const SkipCsrf = () => SetMetadata(SKIP_CSRF, true);
