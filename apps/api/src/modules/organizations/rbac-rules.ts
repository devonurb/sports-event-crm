import { OWNER_ROLE_KEY, isEventScopable } from '@crm/shared-types';
import type { ActorContext } from '../../common/access/actor';
import { ApiError } from '../../common/errors/api-error';

/**
 * Regras invioláveis do RBAC §4.2, verificadas no serviço e não configuráveis.
 */

export interface RoleLike {
  id: string;
  key: string;
  isSystem: boolean;
  permissions: readonly string[];
}

const rule = (code: string, path: string, message: string) =>
  new ApiError('BUSINESS_RULE', message, [{ path, code, message }]);

export const isOwnerRole = (role: Pick<RoleLike, 'key' | 'isSystem'>) =>
  role.isSystem && role.key === OWNER_ROLE_KEY;

/** Chave usada para achar as exceções do papel padrão (R8): papel personalizado nunca herda as do padrão. */
export const scopeKeyOf = (role: Pick<RoleLike, 'id' | 'key' | 'isSystem'>) =>
  role.isSystem ? role.key : `custom:${role.id}`;

/** R3 — sem escalada: o conjunto concedido tem de estar contido nas permissões efetivas de quem concede. */
export function assertNoEscalation(actor: ActorContext, permissions: readonly string[]): void {
  const missing = permissions.filter((p) => !actor.permissions.has(p as never));
  if (missing.length > 0) {
    throw new ApiError('FORBIDDEN', 'Você não pode conceder ou alterar permissões que não tem.', [
      {
        path: 'permissions',
        code: 'ESCALATION',
        message: `Permissões fora do seu alcance: ${missing.join(', ')}`,
      },
    ]);
  }
}

/** R2 — só um Proprietário atribui ou remove o papel Proprietário. */
export function assertOwnerRoleChange(actor: ActorContext, role: Pick<RoleLike, 'key' | 'isSystem'>): void {
  if (isOwnerRole(role) && !isOwnerRole(actor.role)) {
    throw new ApiError('FORBIDDEN', 'Só um Proprietário atribui ou remove o papel Proprietário.');
  }
}

/**
 * Quem age pode mexer na membership de outra pessoa? R4 (não a própria), R2 e R3 sobre o papel atual dela
 * (nota ¹ do RBAC §4.1: o Administrador não altera quem tem permissões que ele não tem).
 */
export function assertCanManageMember(
  actor: ActorContext,
  target: { userId: string | null; role: RoleLike },
): void {
  if (target.userId !== null && target.userId === actor.userId) {
    throw rule('SELF_CHANGE', 'membershipId', 'Ninguém altera o próprio papel, escopo ou acesso.');
  }
  assertOwnerRoleChange(actor, target.role);
  assertNoEscalation(actor, target.role.permissions);
}

/** R8 — membership restrita a eventos só recebe papel cujas permissões sejam de evento. */
export function assertScopeFits(role: RoleLike, allEvents: boolean): void {
  if (!allEvents && !isEventScopable(scopeKeyOf(role), role.permissions)) {
    throw rule(
      'ROLE_NOT_EVENT_SCOPABLE',
      'roleId',
      'Este papel tem permissões da organização inteira e não pode ser restrito a eventos.',
    );
  }
}

/** R1 — a organização mantém ao menos um Proprietário ativo. */
export function assertKeepsAnOwner(activeOwnersAfter: number): void {
  if (activeOwnersAfter < 1) {
    throw rule('LAST_OWNER', 'roleId', 'A organização precisa de ao menos um Proprietário ativo.');
  }
}
