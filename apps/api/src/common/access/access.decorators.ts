import { SetMetadata, applyDecorators, createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { PermissionKey } from '@crm/shared-types';
import type { ActorContext } from './actor';
import { ApiParam } from '@nestjs/swagger';

export const IS_PUBLIC = 'crm:isPublic';
export const AUTHENTICATED = 'crm:authenticated';
export const STEP_UP = 'crm:stepUp';
export const REQUIRED_PERMISSION = 'crm:requiredPermission';
export const SKIP_CSRF = 'crm:skipCsrf';
export const ORG_MEMBER = 'crm:orgMember';

/** Parâmetro de rota com o slug da organização ativa (API §1: `/orgs/{orgSlug}/…`). */
export const ORG_SLUG_PARAM = 'orgSlug';

export interface PermissionRequirement {
  permission: PermissionKey;
  /**
   * De onde vem o evento para checar o escopo (RBAC §9.2):
   * - `none`: rota da organização; listagens aplicam o escopo no WHERE (`eventFilter`);
   * - `fromParam`: o guard confere `:eventId` contra o escopo (só em rotas cujo recurso é o evento);
   * - `fromResource`: o handler carrega o recurso com tenant e chama `assertEventAccess`.
   */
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

/**
 * Permissão do catálogo exigida pela rota de organização (RBAC §9.2). O guard resolve a membership pelo
 * `:orgSlug` (sem membership ativa → 404), confere a permissão (403), o MFA (`MFA_REQUIRED`/`STEP_UP_REQUIRED`)
 * e a suspensão da organização (423), e abre a transação com o contexto da organização.
 */
export const RequirePermission = (
  permission: PermissionKey,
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

/** Rota de organização que só exige membership ativa (ex.: `GET /orgs/{slug}/me`). */
export const OrgMember = () => SetMetadata(ORG_MEMBER, true);

/** Contexto de quem age, montado pelo guard em rotas de organização. */
export const CurrentActor = createParamDecorator((_: unknown, ctx: ExecutionContext): ActorContext => {
  const actor = ctx.switchToHttp().getRequest<{ actor?: ActorContext }>().actor;
  if (!actor) throw new Error('CurrentActor usado em rota sem @RequirePermission ou @OrgMember');
  return actor;
});

/** Documenta no OpenAPI o `:orgSlug` das rotas de organização (lido pelo guard, não pelo handler). */
export const ApiOrgSlug = () =>
  ApiParam({
    name: ORG_SLUG_PARAM,
    description: 'Endereço da organização (slug)',
    schema: { type: 'string' },
  });
