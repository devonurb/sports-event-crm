import { Injectable } from '@nestjs/common';
import { defaultRole, isEventScopable, isPermissionKey, uuidv7, type PermissionKey } from '@crm/shared-types';
import type { CreateRoleRequest, RoleResponse, UpdateRoleRequest } from '@crm/validation';
import type { Prisma } from '@prisma/client';
import type { ActorContext } from '../../common/access/actor';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { TenantDb } from '../../database/tenant-db';
import type { RequestMeta } from '../identity/request-context';
import { assertNoEscalation, isOwnerRole, scopeKeyOf } from './rbac-rules';

const roleSelect = {
  id: true,
  key: true,
  name: true,
  description: true,
  isSystem: true,
  version: true,
  permissions: { select: { permissionKey: true } },
  _count: { select: { memberships: { where: { status: { in: ['ACTIVE', 'INVITED'] } } } } },
} satisfies Prisma.RoleSelect;

type RoleRow = Prisma.RoleGetPayload<{ select: typeof roleSelect }>;

const permissionsOf = (row: RoleRow): PermissionKey[] =>
  row.permissions.map((p) => p.permissionKey).filter(isPermissionKey);

const toResponse = (row: RoleRow): RoleResponse => {
  const permissions = permissionsOf(row);
  return {
    id: row.id,
    key: row.key,
    name: row.name,
    description: row.description,
    isSystem: row.isSystem,
    locked: isOwnerRole(row),
    eventScopable: isEventScopable(scopeKeyOf(row), permissions),
    permissions,
    memberCount: row._count.memberships,
    version: row.version,
  };
};

const rule = (code: string, path: string, message: string) =>
  new ApiError('BUSINESS_RULE', message, [{ path, code, message }]);

/** Papéis: padrão (editáveis, exceto Proprietário) e personalizados (PRD RF06; RBAC §4, R3, R5, R8). */
@Injectable()
export class RolesService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<RoleResponse[]> {
    const rows = await this.db.client().role.findMany({
      where: { deletedAt: null },
      select: roleSelect,
      orderBy: [{ isSystem: 'desc' }, { createdAt: 'asc' }],
    });
    return rows.map(toResponse);
  }

  async create(actor: ActorContext, input: CreateRoleRequest, meta: RequestMeta): Promise<RoleResponse> {
    assertNoEscalation(actor, input.permissions);
    const tx = this.db.client();
    const id = uuidv7();
    await tx.role.create({
      data: {
        id,
        organizationId: actor.organizationId,
        key: `custom_${id.replace(/-/g, '').slice(-12)}`,
        name: input.name,
        description: input.description ?? null,
        isSystem: false,
      },
    });
    await this.setPermissions(tx, actor.organizationId, id, input.permissions);
    await this.record(tx, actor, 'roles.create', id, { permissions: input.permissions }, meta);
    return toResponse(await tx.role.findUniqueOrThrow({ where: { id }, select: roleSelect }));
  }

  async update(
    actor: ActorContext,
    roleId: string,
    input: UpdateRoleRequest,
    expectedVersion: number,
    meta: RequestMeta,
  ): Promise<RoleResponse> {
    const tx = this.db.client();
    const role = await this.load(tx, roleId);
    return this.change(tx, actor, role, expectedVersion, meta, {
      name: input.name,
      description: input.description,
      permissions: input.permissions,
      action: 'roles.update',
    });
  }

  /** "Restaurar padrão" de um papel do sistema (RBAC §4). */
  async reset(
    actor: ActorContext,
    roleId: string,
    expectedVersion: number,
    meta: RequestMeta,
  ): Promise<RoleResponse> {
    const tx = this.db.client();
    const role = await this.load(tx, roleId);
    const def = role.isSystem ? defaultRole(role.key) : undefined;
    if (!def) throw rule('NOT_A_DEFAULT_ROLE', 'roleId', 'Só papéis padrão podem ser restaurados.');
    return this.change(tx, actor, role, expectedVersion, meta, {
      name: def.name,
      description: null,
      permissions: [...def.permissions],
      action: 'roles.reset',
    });
  }

  async remove(
    actor: ActorContext,
    roleId: string,
    expectedVersion: number,
    meta: RequestMeta,
  ): Promise<void> {
    const tx = this.db.client();
    const role = await this.load(tx, roleId);
    if (role.isSystem) throw rule('ROLE_LOCKED', 'roleId', 'Papéis padrão não podem ser excluídos.');
    if (role._count.memberships > 0) {
      throw rule('ROLE_IN_USE', 'roleId', 'Troque o papel dos membros antes de excluí-lo.');
    }
    assertNoEscalation(actor, permissionsOf(role));
    const { count } = await tx.role.updateMany({
      where: { id: roleId, version: expectedVersion, deletedAt: null },
      data: { deletedAt: new Date(), version: { increment: 1 } },
    });
    if (count === 0) throw new ApiError('PRECONDITION_FAILED');
    await this.record(tx, actor, 'roles.delete', roleId, { permissions: permissionsOf(role) }, meta);
  }

  private async change(
    tx: Prisma.TransactionClient,
    actor: ActorContext,
    role: RoleRow,
    expectedVersion: number,
    meta: RequestMeta,
    next: {
      name?: string;
      description?: string | null;
      permissions?: PermissionKey[];
      action: 'roles.update' | 'roles.reset';
    },
  ): Promise<RoleResponse> {
    if (isOwnerRole(role)) throw rule('ROLE_LOCKED', 'roleId', 'O papel Proprietário não pode ser editado.');
    const before = permissionsOf(role);
    // R3/R5: quem edita não mexe em papel com permissões que não tem, nem concede as que não tem.
    assertNoEscalation(actor, before);
    if (next.permissions) {
      assertNoEscalation(actor, next.permissions);
      // R8: o papel não pode deixar de ser restringível a eventos se já houver membro restrito com ele.
      if (!isEventScopable(scopeKeyOf(role), next.permissions)) {
        const restricted = await tx.membership.count({
          where: { roleId: role.id, allEvents: false, status: { in: ['ACTIVE', 'INVITED'] } },
        });
        if (restricted > 0) {
          throw rule(
            'ROLE_NOT_EVENT_SCOPABLE',
            'permissions',
            'Há membros restritos a eventos com este papel; permissões da organização inteira não podem ser incluídas.',
          );
        }
      }
    }

    const { count } = await tx.role.updateMany({
      where: { id: role.id, version: expectedVersion, deletedAt: null },
      data: {
        ...(next.name !== undefined ? { name: next.name } : {}),
        ...(next.description !== undefined ? { description: next.description } : {}),
        version: { increment: 1 },
      },
    });
    if (count === 0) throw new ApiError('PRECONDITION_FAILED');

    let affected: string[] = [];
    if (next.permissions) {
      await tx.rolePermission.deleteMany({ where: { roleId: role.id } });
      await this.setPermissions(tx, actor.organizationId, role.id, next.permissions);
      // R5: a mudança vale para todos os membros do papel já na próxima requisição.
      const members = await tx.membership.findMany({
        where: { roleId: role.id, status: { in: ['ACTIVE', 'INVITED'] } },
        select: { id: true },
      });
      affected = members.map((m) => m.id);
      await tx.membership.updateMany({
        where: { id: { in: affected } },
        data: { permissionsVersion: { increment: 1 } },
      });
    }
    await this.record(
      tx,
      actor,
      next.action,
      role.id,
      { before, after: next.permissions ?? before, affectedMemberships: affected },
      meta,
    );
    return toResponse(await tx.role.findUniqueOrThrow({ where: { id: role.id }, select: roleSelect }));
  }

  private async load(tx: Prisma.TransactionClient, roleId: string): Promise<RoleRow> {
    const role = await tx.role.findFirst({ where: { id: roleId, deletedAt: null }, select: roleSelect });
    if (!role) throw new ApiError('NOT_FOUND');
    return role;
  }

  private async setPermissions(
    tx: Prisma.TransactionClient,
    organizationId: string,
    roleId: string,
    permissions: readonly PermissionKey[],
  ): Promise<void> {
    await tx.rolePermission.createMany({
      data: permissions.map((permissionKey) => ({ organizationId, roleId, permissionKey })),
    });
  }

  private record(
    tx: Prisma.TransactionClient,
    actor: ActorContext,
    action: string,
    roleId: string,
    metadata: Record<string, unknown>,
    meta: RequestMeta,
  ): Promise<void> {
    return this.audit.record(tx, {
      organizationId: actor.organizationId,
      action,
      actorType: 'USER',
      actorId: actor.userId,
      entityType: 'role',
      entityId: roleId,
      metadata,
      ip: meta.ip,
      requestId: meta.requestId,
    });
  }
}
