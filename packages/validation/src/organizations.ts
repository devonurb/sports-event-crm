import { z } from 'zod';
import {
  DPA_VERSION,
  PERMISSION_KEYS,
  isValidCnpj,
  isValidCpf,
  normalizeDocument,
  type PermissionKey,
} from '@crm/shared-types';
import { emailSchema } from './auth.js';
import { dateTimeSchema, uuidSchema } from './primitives.js';

/**
 * Contratos de organização, equipe, papéis e auditoria (API §5.1; RBAC).
 */

/** Slugs que colidiriam com rotas ou confundiriam pessoas. */
export const RESERVED_SLUGS = new Set([
  'admin',
  'api',
  'app',
  'conta',
  'entrar',
  'cadastro',
  'convite',
  'login',
  'logout',
  'me',
  'new',
  'nova',
  'orgs',
  'organizacoes',
  'plataforma',
  'platform',
  'public',
  'publico',
  'suporte',
  'support',
  'www',
]);

export const slugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$/, {
    error: 'Use de 3 a 40 letras minúsculas, números ou hífen, sem hífen nas pontas',
  })
  .refine((s) => !s.includes('--'), { error: 'Não use dois hífens seguidos' })
  .refine((s) => !RESERVED_SLUGS.has(s), { error: 'Este endereço é reservado' });

/** Sugere um slug a partir do nome (sem acentos, minúsculas, hífens). */
export function slugify(name: string): string {
  return name
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

/** Telefone brasileiro ou internacional em E.164 (`+5511987654321`). */
export const phoneSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s().-]/g, ''))
  .pipe(z.string().regex(/^\+?[1-9]\d{9,14}$/, { error: 'Telefone inválido' }));

const nameSchema = (label: string) =>
  z
    .string()
    .trim()
    .min(2, { error: `Informe ${label}` })
    .max(160);

export const organizationTypeSchema = z.enum(['INDIVIDUAL', 'COMPANY']);

export const createOrganizationRequestSchema = z
  .strictObject({
    type: organizationTypeSchema,
    legalName: nameSchema('o nome ou a razão social'),
    tradeName: nameSchema('o nome de exibição'),
    document: z.string().trim().min(11).max(20).transform(normalizeDocument),
    slug: slugSchema,
    contactEmail: emailSchema,
    contactPhone: phoneSchema.optional(),
    /** Aceite do contrato de tratamento de dados (SECURITY-LGPD §2). */
    acceptDpa: z.literal(true, { error: 'É preciso aceitar o contrato de tratamento de dados' }),
    dpaVersion: z.literal(DPA_VERSION, { error: 'Versão do contrato desatualizada; recarregue a página' }),
  })
  .superRefine((v, ctx) => {
    const valid = v.type === 'INDIVIDUAL' ? isValidCpf(v.document) : isValidCnpj(v.document);
    if (!valid) {
      ctx.addIssue({
        code: 'custom',
        path: ['document'],
        message: v.type === 'INDIVIDUAL' ? 'CPF inválido' : 'CNPJ inválido',
      });
    }
  });

export const updateOrganizationRequestSchema = z
  .strictObject({
    legalName: nameSchema('o nome ou a razão social').optional(),
    tradeName: nameSchema('o nome de exibição').optional(),
    contactEmail: emailSchema.optional(),
    contactPhone: phoneSchema.nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { error: 'Nada para alterar' });

export const organizationStatusSchema = z.enum(['PENDING_VERIFICATION', 'VERIFIED', 'SUSPENDED']);

export const organizationResponseSchema = z.object({
  id: uuidSchema,
  slug: z.string(),
  type: organizationTypeSchema,
  legalName: z.string(),
  tradeName: z.string(),
  /** Documento mascarado; o completo não sai da API (RBAC §5). */
  documentMasked: z.string(),
  contactEmail: z.string(),
  contactPhone: z.string().nullable(),
  status: organizationStatusSchema,
  dpaVersion: z.string().nullable(),
  dpaAcceptedAt: dateTimeSchema.nullable(),
  version: z.int(),
  createdAt: dateTimeSchema,
});

const permissionKeySchema = z.enum(PERMISSION_KEYS as [PermissionKey, ...PermissionKey[]]);

export const eventScopeSchema = z.discriminatedUnion('all', [
  z.object({ all: z.literal(true) }),
  z.object({ all: z.literal(false), eventIds: z.array(uuidSchema) }),
]);

/** `GET /orgs/{slug}/me` (RBAC §9.4): a interface só usa para exibição; quem decide é a API. */
export const organizationMeResponseSchema = z.object({
  organization: z.object({
    id: uuidSchema,
    slug: z.string(),
    tradeName: z.string(),
    status: organizationStatusSchema,
  }),
  membershipId: uuidSchema,
  role: z.object({ id: uuidSchema, key: z.string(), name: z.string() }),
  permissions: z.array(permissionKeySchema),
  /** Permissões do papel que estão inativas porque a pessoa não ativou o MFA (RBAC §6). */
  permissionsNeedingMfa: z.array(permissionKeySchema),
  eventScope: eventScopeSchema,
  mfa: z.object({ enabled: z.boolean(), verifiedAt: dateTimeSchema.nullable() }),
});

// Equipe

export const membershipStatusSchema = z.enum(['INVITED', 'ACTIVE', 'REVOKED']);

export const memberResponseSchema = z.object({
  id: uuidSchema,
  status: membershipStatusSchema,
  email: z.string(),
  user: z.object({ id: uuidSchema, fullName: z.string() }).nullable(),
  role: z.object({ id: uuidSchema, key: z.string(), name: z.string() }),
  allEvents: z.boolean(),
  eventIds: z.array(uuidSchema),
  inviteExpiresAt: dateTimeSchema.nullable(),
  acceptedAt: dateTimeSchema.nullable(),
  createdAt: dateTimeSchema,
});
export const memberListResponseSchema = z.array(memberResponseSchema);

const scopeFields = {
  allEvents: z.boolean().default(true),
  eventIds: z.array(uuidSchema).max(200).default([]),
};
const scopeConsistent = (v: { allEvents?: boolean; eventIds?: string[] }) =>
  v.allEvents === undefined ||
  (v.allEvents ? (v.eventIds ?? []).length === 0 : (v.eventIds ?? []).length > 0);
const scopeMessage = { error: 'Escolha "todos os eventos" ou ao menos um evento', path: ['eventIds'] };

export const inviteMemberRequestSchema = z
  .strictObject({ email: emailSchema, roleId: uuidSchema, ...scopeFields })
  .refine(scopeConsistent, scopeMessage);

export const updateMemberRequestSchema = z
  .strictObject({
    roleId: uuidSchema.optional(),
    allEvents: z.boolean().optional(),
    eventIds: z.array(uuidSchema).max(200).optional(),
  })
  .refine((v) => v.roleId !== undefined || v.allEvents !== undefined, { error: 'Nada para alterar' })
  .refine((v) => v.eventIds === undefined || v.allEvents !== undefined, {
    error: 'Informe allEvents junto com eventIds',
    path: ['eventIds'],
  })
  .refine(scopeConsistent, scopeMessage);

/** Token do convite: `<id da organização>.<segredo>` (ADR-0020). */
export const invitationTokenSchema = z
  .string()
  .regex(/^[0-9a-f-]{36}\.[A-Za-z0-9_-]{20,200}$/, { error: 'Convite inválido' });

export const acceptInvitationRequestSchema = z.strictObject({ token: invitationTokenSchema });
export const acceptInvitationResponseSchema = z.object({
  organization: z.object({ slug: z.string(), tradeName: z.string() }),
});

// Papéis

export const roleResponseSchema = z.object({
  id: uuidSchema,
  key: z.string(),
  name: z.string(),
  description: z.string().nullable(),
  isSystem: z.boolean(),
  /** Proprietário: não pode ser editado nem excluído. */
  locked: z.boolean(),
  /** Pode ser atribuído a membro restrito a eventos (RBAC R8). */
  eventScopable: z.boolean(),
  permissions: z.array(permissionKeySchema),
  memberCount: z.int(),
  version: z.int(),
});
export const roleListResponseSchema = z.array(roleResponseSchema);

const roleNameSchema = z.string().trim().min(2, { error: 'Informe o nome do papel' }).max(60);
const rolePermissionsSchema = z
  .array(permissionKeySchema)
  .min(1, { error: 'Escolha ao menos uma permissão' })
  .transform((keys): PermissionKey[] => [...new Set<PermissionKey>(keys)]);

export const createRoleRequestSchema = z.strictObject({
  name: roleNameSchema,
  description: z.string().trim().max(300).optional(),
  permissions: rolePermissionsSchema,
});

export const updateRoleRequestSchema = z
  .strictObject({
    name: roleNameSchema.optional(),
    description: z.string().trim().max(300).nullable().optional(),
    permissions: rolePermissionsSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { error: 'Nada para alterar' });

export const permissionCatalogResponseSchema = z.array(
  z.object({
    key: permissionKeySchema,
    group: z.string(),
    scope: z.enum(['ORGANIZATION', 'EVENT']),
    sensitivity: z.enum(['LOW', 'MEDIUM', 'HIGH']),
    requiresMfa: z.boolean(),
    description: z.string(),
  }),
);

// Auditoria

export const auditLogQuerySchema = z.strictObject({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.string().max(100).optional(),
  actorId: uuidSchema.optional(),
  action: z.string().max(100).optional(),
  entityType: z.string().max(100).optional(),
  entityId: uuidSchema.optional(),
  from: dateTimeSchema.optional(),
  to: dateTimeSchema.optional(),
});

export const auditLogResponseSchema = z.object({
  id: uuidSchema,
  actorType: z.string(),
  actor: z.object({ id: uuidSchema, fullName: z.string().nullable() }).nullable(),
  action: z.string(),
  entityType: z.string(),
  entityId: uuidSchema.nullable(),
  metadata: z.record(z.string(), z.unknown()).nullable(),
  ip: z.string().nullable(),
  requestId: z.string().nullable(),
  createdAt: dateTimeSchema,
});
export const auditLogListResponseSchema = z.array(auditLogResponseSchema);

export type CreateOrganizationRequest = z.infer<typeof createOrganizationRequestSchema>;
export type UpdateOrganizationRequest = z.infer<typeof updateOrganizationRequestSchema>;
export type OrganizationResponse = z.infer<typeof organizationResponseSchema>;
export type OrganizationMeResponse = z.infer<typeof organizationMeResponseSchema>;
export type MemberResponse = z.infer<typeof memberResponseSchema>;
export type InviteMemberRequest = z.infer<typeof inviteMemberRequestSchema>;
export type UpdateMemberRequest = z.infer<typeof updateMemberRequestSchema>;
export type RoleResponse = z.infer<typeof roleResponseSchema>;
export type CreateRoleRequest = z.infer<typeof createRoleRequestSchema>;
export type UpdateRoleRequest = z.infer<typeof updateRoleRequestSchema>;
export type AuditLogQuery = z.infer<typeof auditLogQuerySchema>;
export type AuditLogResponse = z.infer<typeof auditLogResponseSchema>;
