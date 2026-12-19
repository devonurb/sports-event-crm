import { PERMISSION_KEYS, type PermissionKey } from './permissions.js';

/**
 * Papéis padrão criados com toda organização (RBAC §4.1). Fonte única da matriz: a API cria os papéis a partir
 * daqui e o teste de matriz gera os casos a partir daqui.
 */
export interface DefaultRoleDefinition {
  key: DefaultRoleKey;
  name: string;
  permissions: readonly PermissionKey[];
  /** Permissões de escopo ORGANIZATION que somem da permissão efetiva quando a membership é restrita a eventos (R8). */
  removableWhenEventScoped: readonly PermissionKey[];
  /** Proprietário: não pode ser editado nem excluído. */
  locked: boolean;
}

export type DefaultRoleKey =
  'owner' | 'admin' | 'finance' | 'event_manager' | 'support' | 'checkin' | 'marketing';

export const OWNER_ROLE_KEY: DefaultRoleKey = 'owner';

const REGISTRATION_EDIT = [
  'registrations.change_category',
  'registrations.transfer',
  'registrations.cancel',
] as const satisfies readonly PermissionKey[];

export const DEFAULT_ROLES: readonly DefaultRoleDefinition[] = [
  {
    key: 'owner',
    name: 'Proprietário',
    permissions: PERMISSION_KEYS,
    removableWhenEventScoped: [],
    locked: true,
  },
  {
    key: 'admin',
    name: 'Administrador',
    locked: false,
    removableWhenEventScoped: [],
    permissions: [
      'organization.read',
      'organization.update',
      'members.read',
      'members.invite',
      'members.revoke',
      'members.update_role',
      'audit.read',
      'events.create',
      'events.read',
      'events.update',
      'events.publish',
      'pricing.manage',
      'coupons.manage',
      'courtesies.issue',
      'registrations.read',
      'registrations.create_manual',
      ...REGISTRATION_EDIT,
      'registrations.reclassify',
      'participants.read_contact',
      'participants.read_document',
      'participants.read_sensitive',
      'participants.update',
      'participants.export',
      'finance.read_event',
      'finance.read_org',
      'finance.export',
      'orders.read',
      'refunds.request',
      'refunds.approve',
      'checkin.perform',
      'checkin.undo',
      'bibs.manage',
      'results.manage',
      'communications.send_operational',
      'communications.send_marketing',
      'support.manage',
      'privacy_requests.manage',
    ],
  },
  {
    key: 'finance',
    name: 'Financeiro',
    locked: false,
    removableWhenEventScoped: [],
    permissions: [
      'organization.read',
      'members.read',
      'audit.read',
      'events.read',
      'registrations.read',
      'participants.read_contact',
      'participants.read_document',
      'participants.export',
      'finance.read_event',
      'finance.read_org',
      'finance.export',
      'orders.read',
      'refunds.request',
      'refunds.approve',
      'payouts.manage',
    ],
  },
  {
    key: 'event_manager',
    name: 'Gerente de eventos',
    locked: false,
    removableWhenEventScoped: ['events.create'],
    permissions: [
      'events.create',
      'events.read',
      'events.update',
      'events.publish',
      'pricing.manage',
      'coupons.manage',
      'courtesies.issue',
      'registrations.read',
      'registrations.create_manual',
      ...REGISTRATION_EDIT,
      'registrations.reclassify',
      'participants.read_contact',
      'participants.read_sensitive',
      'participants.update',
      'participants.export',
      'finance.read_event',
      'orders.read',
      'refunds.request',
      'checkin.perform',
      'checkin.undo',
      'bibs.manage',
      'results.manage',
      'communications.send_operational',
      'support.manage',
    ],
  },
  {
    key: 'support',
    name: 'Atendimento',
    locked: false,
    removableWhenEventScoped: [],
    permissions: [
      'events.read',
      'registrations.read',
      'registrations.create_manual',
      ...REGISTRATION_EDIT,
      'participants.read_contact',
      'participants.read_document',
      'participants.update',
      'orders.read',
      'refunds.request',
      'checkin.perform',
      'communications.send_operational',
      'support.manage',
    ],
  },
  {
    key: 'checkin',
    name: 'Credenciamento',
    locked: false,
    removableWhenEventScoped: [],
    permissions: ['events.read', 'registrations.read', 'checkin.perform'],
  },
  {
    key: 'marketing',
    name: 'Marketing',
    locked: false,
    removableWhenEventScoped: [],
    permissions: [
      'organization.read',
      'events.read',
      'communications.send_operational',
      'communications.send_marketing',
    ],
  },
];

export function defaultRole(key: string): DefaultRoleDefinition | undefined {
  return DEFAULT_ROLES.find((r) => r.key === key);
}
