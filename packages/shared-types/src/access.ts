import { defaultRole } from './default-roles.js';
import { isPermissionKey, permissionDefinition, type PermissionKey } from './permissions.js';

/**
 * Regras de permissão efetiva compartilhadas pela API (decisão) e pela interface (só exibição) — RBAC §2.1, §6, R8.
 */

export type EventScope = { all: true } | { all: false; eventIds: readonly string[] };

/** Papel pode ser atribuído a membership restrita a eventos? (R8) */
export function isEventScopable(roleKey: string, permissions: readonly string[]): boolean {
  const removable = new Set<string>(defaultRole(roleKey)?.removableWhenEventScoped ?? []);
  return permissions.every(
    (key) => !isPermissionKey(key) || permissionDefinition(key).scope === 'EVENT' || removable.has(key),
  );
}

/**
 * Permissões efetivas de uma membership ativa:
 * - restrita a eventos: tira as `ORGANIZATION` removíveis do papel padrão (nota ² do RBAC §4.1);
 * - sem MFA ativo: tira as de sensibilidade alta (RBAC §6), que ficam inativas até a pessoa configurar o MFA.
 */
export function effectivePermissions(input: {
  roleKey: string;
  rolePermissions: readonly string[];
  allEvents: boolean;
  mfaEnabled: boolean;
}): PermissionKey[] {
  const removable = new Set<string>(defaultRole(input.roleKey)?.removableWhenEventScoped ?? []);
  return input.rolePermissions.filter((key): key is PermissionKey => {
    if (!isPermissionKey(key)) return false;
    const def = permissionDefinition(key);
    if (!input.allEvents && def.scope === 'ORGANIZATION' && removable.has(key)) return false;
    if (!input.mfaEnabled && def.sensitivity === 'HIGH') return false;
    return true;
  });
}

/** Permissões do papel que ficam inativas sem MFA (a interface leva a pessoa à configuração). */
export function permissionsNeedingMfa(rolePermissions: readonly string[]): PermissionKey[] {
  return rolePermissions.filter(
    (key): key is PermissionKey => isPermissionKey(key) && permissionDefinition(key).sensitivity === 'HIGH',
  );
}

/** A permissão vale neste evento? Escopo ORGANIZATION ignora o evento; EVENT exige alcance. */
export function permissionReachesEvent(
  key: PermissionKey,
  scope: EventScope,
  eventId: string | null,
): boolean {
  if (permissionDefinition(key).scope === 'ORGANIZATION') return true;
  if (scope.all) return true;
  return eventId !== null && scope.eventIds.includes(eventId);
}
