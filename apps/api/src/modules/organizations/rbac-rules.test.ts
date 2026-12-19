import { DEFAULT_ROLES, effectivePermissions, type PermissionKey } from '@crm/shared-types';
import { describe, expect, it } from 'vitest';
import type { ActorContext } from '../../common/access/actor';
import { ApiError } from '../../common/errors/api-error';
import {
  assertCanManageMember,
  assertKeepsAnOwner,
  assertNoEscalation,
  assertOwnerRoleChange,
  assertScopeFits,
  scopeKeyOf,
} from './rbac-rules';

const role = (key: string) => {
  const def = DEFAULT_ROLES.find((r) => r.key === key)!;
  return { id: `id-${key}`, key, isSystem: true, permissions: def.permissions as readonly string[] };
};

const actorWith = (key: string, userId = 'u-actor'): ActorContext => {
  const r = role(key);
  const perms = effectivePermissions({
    roleKey: key,
    rolePermissions: r.permissions as PermissionKey[],
    allEvents: true,
    mfaEnabled: true,
  });
  return {
    userId,
    sessionId: 's',
    organizationId: 'o',
    organizationSlug: 'org',
    organizationStatus: 'VERIFIED',
    membershipId: 'm',
    role: { id: r.id, key, name: key, isSystem: true },
    rolePermissions: r.permissions as PermissionKey[],
    permissions: new Set(perms),
    eventScope: { all: true },
    mfaEnabled: true,
    mfaVerifiedAt: new Date(),
  };
};

const codeOf = (fn: () => void) => {
  try {
    fn();
  } catch (error) {
    const e = error as ApiError;
    return e.errors?.[0]?.code ?? e.code;
  }
  return null;
};

describe('regras invioláveis do RBAC (§4.2)', () => {
  it('R1: sem Proprietário ativo depois da mudança → LAST_OWNER', () => {
    expect(codeOf(() => assertKeepsAnOwner(0))).toBe('LAST_OWNER');
    expect(codeOf(() => assertKeepsAnOwner(1))).toBeNull();
  });

  it('R2: só Proprietário atribui ou remove o papel Proprietário', () => {
    expect(codeOf(() => assertOwnerRoleChange(actorWith('admin'), role('owner')))).toBe('FORBIDDEN');
    expect(codeOf(() => assertOwnerRoleChange(actorWith('owner'), role('owner')))).toBeNull();
    // Papel personalizado com chave "owner" não é o Proprietário.
    expect(
      codeOf(() => assertOwnerRoleChange(actorWith('admin'), { key: 'owner', isSystem: false })),
    ).toBeNull();
  });

  it('R3: não concede permissão que não tem', () => {
    expect(codeOf(() => assertNoEscalation(actorWith('admin'), ['roles.manage']))).toBe('ESCALATION');
    expect(codeOf(() => assertNoEscalation(actorWith('admin'), role('support').permissions))).toBeNull();
    expect(codeOf(() => assertNoEscalation(actorWith('admin'), role('finance').permissions))).toBe(
      'ESCALATION',
    );
  });

  it('R4: ninguém altera a própria membership; Administrador não mexe em quem tem mais que ele', () => {
    const admin = actorWith('admin');
    expect(codeOf(() => assertCanManageMember(admin, { userId: admin.userId, role: role('admin') }))).toBe(
      'SELF_CHANGE',
    );
    expect(codeOf(() => assertCanManageMember(admin, { userId: 'x', role: role('owner') }))).toBe(
      'FORBIDDEN',
    );
    expect(codeOf(() => assertCanManageMember(admin, { userId: 'x', role: role('finance') }))).toBe(
      'ESCALATION',
    );
    expect(codeOf(() => assertCanManageMember(admin, { userId: 'x', role: role('checkin') }))).toBeNull();
    // Convite pendente (sem usuário) não é "a própria".
    expect(codeOf(() => assertCanManageMember(admin, { userId: null, role: role('checkin') }))).toBeNull();
  });

  it('R8: restrição a eventos só com papel de evento', () => {
    expect(codeOf(() => assertScopeFits(role('admin'), false))).toBe('ROLE_NOT_EVENT_SCOPABLE');
    expect(codeOf(() => assertScopeFits(role('admin'), true))).toBeNull();
    expect(codeOf(() => assertScopeFits(role('event_manager'), false))).toBeNull();
    expect(codeOf(() => assertScopeFits(role('checkin'), false))).toBeNull();
    // Personalizado com as permissões do Gerente de eventos não herda a exceção de events.create.
    const custom = { ...role('event_manager'), id: 'c1', key: 'custom_x', isSystem: false };
    expect(scopeKeyOf(custom)).toBe('custom:c1');
    expect(codeOf(() => assertScopeFits(custom, false))).toBe('ROLE_NOT_EVENT_SCOPABLE');
  });
});
