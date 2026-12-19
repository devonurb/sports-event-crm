import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROLES,
  PERMISSIONS,
  PERMISSION_KEYS,
  effectivePermissions,
  isEventScopable,
  isValidCnpj,
  isValidCpf,
  maskDocument,
  permissionReachesEvent,
} from './index.js';

describe('catálogo e papéis padrão', () => {
  it('chaves únicas, no formato recurso.ação', () => {
    expect(new Set(PERMISSION_KEYS).size).toBe(PERMISSIONS.length);
    for (const key of PERMISSION_KEYS) expect(key).toMatch(/^[a-z_]+\.[a-z_]+$/);
  });

  it('papéis padrão só usam chaves do catálogo e sem repetição', () => {
    for (const role of DEFAULT_ROLES) {
      expect(new Set(role.permissions).size, role.key).toBe(role.permissions.length);
    }
  });

  it('matriz: pontos de controle do RBAC §4.1', () => {
    const role = (k: string) => DEFAULT_ROLES.find((r) => r.key === k)!.permissions as readonly string[];
    expect(role('owner')).toHaveLength(PERMISSIONS.length);
    expect(role('admin')).not.toContain('roles.manage');
    expect(role('admin')).not.toContain('participants.read_health');
    expect(role('admin')).not.toContain('events.cancel');
    expect(role('finance')).toContain('payouts.manage');
    expect(role('checkin')).toEqual(['events.read', 'registrations.read', 'checkin.perform']);
    expect(
      DEFAULT_ROLES.filter((r) => role(r.key).includes('participants.read_health')).map((r) => r.key),
    ).toEqual(['owner']);
  });

  it('R8: quais papéis podem ser restritos a eventos', () => {
    const scopable = DEFAULT_ROLES.filter((r) => isEventScopable(r.key, r.permissions)).map((r) => r.key);
    expect(scopable).toEqual(['event_manager', 'support', 'checkin']);
    // Papel personalizado não herda a exceção do padrão.
    expect(isEventScopable('custom_x', ['events.read', 'events.create'])).toBe(false);
  });

  it('permissão efetiva: escopo restrito tira events.create do gerente; sem MFA tira as de alta sensibilidade', () => {
    const manager = DEFAULT_ROLES.find((r) => r.key === 'event_manager')!;
    const restricted = effectivePermissions({
      roleKey: 'event_manager',
      rolePermissions: manager.permissions,
      allEvents: false,
      mfaEnabled: true,
    });
    expect(restricted).not.toContain('events.create');
    const noMfa = effectivePermissions({
      roleKey: 'event_manager',
      rolePermissions: manager.permissions,
      allEvents: true,
      mfaEnabled: false,
    });
    expect(noMfa).toContain('events.create');
    expect(noMfa).not.toContain('participants.read_sensitive');
    expect(noMfa).not.toContain('participants.export');
  });

  it('alcance por evento', () => {
    const scope = { all: false as const, eventIds: ['e1'] };
    expect(permissionReachesEvent('events.read', scope, 'e1')).toBe(true);
    expect(permissionReachesEvent('events.read', scope, 'e2')).toBe(false);
    expect(permissionReachesEvent('events.read', scope, null)).toBe(false);
    expect(permissionReachesEvent('members.read', scope, null)).toBe(true);
  });
});

describe('documentos', () => {
  it('CPF', () => {
    expect(isValidCpf('529.982.247-25')).toBe(true);
    expect(isValidCpf('52998224724')).toBe(false);
    expect(isValidCpf('111.111.111-11')).toBe(false);
    expect(isValidCpf('1234')).toBe(false);
  });

  it('CNPJ numérico e alfanumérico', () => {
    expect(isValidCnpj('11.222.333/0001-81')).toBe(true);
    expect(isValidCnpj('11.222.333/0001-82')).toBe(false);
    expect(isValidCnpj('00.000.000/0000-00')).toBe(false);
    // Exemplo oficial da Receita Federal para o CNPJ alfanumérico.
    expect(isValidCnpj('12.ABC.345/01DE-35')).toBe(true);
    expect(isValidCnpj('12.ABC.345/01DE-36')).toBe(false);
  });

  it('máscara', () => {
    expect(maskDocument('529.982.247-25')).toBe('***.982.247-**');
    expect(maskDocument('11222333000181')).toBe('**.222.333/****-**');
  });
});
