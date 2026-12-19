import { permissionReachesEvent, type EventScope, type PermissionKey } from '@crm/shared-types';
import { ApiError } from '../errors/api-error';

/**
 * Quem age numa rota de organização (RBAC §2.1, §9.1). Montado pelo guard a partir da membership ativa;
 * os handlers recebem com `@CurrentActor()`.
 */
export interface ActorContext {
  userId: string;
  sessionId: string;
  organizationId: string;
  organizationSlug: string;
  organizationStatus: 'PENDING_VERIFICATION' | 'VERIFIED' | 'SUSPENDED';
  membershipId: string;
  role: { id: string; key: string; name: string; isSystem: boolean };
  /** Permissões do papel, sem os cortes de MFA e de escopo. */
  rolePermissions: readonly PermissionKey[];
  /** Permissões que valem agora (RBAC §2.1): sem as inativas por falta de MFA e as removidas pelo escopo. */
  permissions: ReadonlySet<PermissionKey>;
  eventScope: EventScope;
  mfaEnabled: boolean;
  mfaVerifiedAt: Date | null;
}

export function actorCan(actor: ActorContext, key: PermissionKey, eventId: string | null = null): boolean {
  return actor.permissions.has(key) && permissionReachesEvent(key, actor.eventScope, eventId);
}

/**
 * EventScopePolicy (RBAC §9.2): o evento vem do recurso carregado do banco com escopo de tenant.
 * Fora do alcance da membership, a resposta é `404` (o recurso "não existe" para ela, RBAC §1.6).
 */
export function assertEventAccess(actor: ActorContext, key: PermissionKey, eventId: string): void {
  if (!actorCan(actor, key, eventId)) throw new ApiError('NOT_FOUND');
}

/** Filtro para listagens com escopo de evento: `undefined` = todos os eventos. */
export function eventFilter(actor: ActorContext): string[] | undefined {
  return actor.eventScope.all ? undefined : [...actor.eventScope.eventIds];
}
