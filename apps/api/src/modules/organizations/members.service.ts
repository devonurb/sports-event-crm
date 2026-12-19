import { Inject, Injectable } from '@nestjs/common';
import { hashToken, randomToken } from '@crm/crypto';
import { isUuid, uuidv7 } from '@crm/shared-types';
import type { InviteMemberRequest, MemberResponse, UpdateMemberRequest } from '@crm/validation';
import type { Prisma } from '@prisma/client';
import type { ActorContext } from '../../common/access/actor';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { OutboxService } from '../../common/notifications/outbox.service';
import { RATE_LIMIT_STORE, enforceLimit, type RateLimitStore } from '../../common/security/rate-limit';
import { TenantDb } from '../../database/tenant-db';
import type { RequestMeta } from '../identity/request-context';
import {
  assertCanManageMember,
  assertKeepsAnOwner,
  assertNoEscalation,
  assertOwnerRoleChange,
  assertScopeFits,
  isOwnerRole,
  type RoleLike,
} from './rbac-rules';
import { uniqueViolation } from './prisma-errors';

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60_000; // PRD RF03
const HOUR_S = 3_600;

const memberSelect = {
  id: true,
  status: true,
  invitedEmail: true,
  allEvents: true,
  inviteExpiresAt: true,
  acceptedAt: true,
  createdAt: true,
  userId: true,
  user: { select: { id: true, fullName: true } },
  role: {
    select: {
      id: true,
      key: true,
      name: true,
      isSystem: true,
      permissions: { select: { permissionKey: true } },
    },
  },
  events: { select: { eventId: true } },
} satisfies Prisma.MembershipSelect;

type MemberRow = Prisma.MembershipGetPayload<{ select: typeof memberSelect }>;

const roleOf = (row: MemberRow['role']): RoleLike => ({
  id: row.id,
  key: row.key,
  isSystem: row.isSystem,
  permissions: row.permissions.map((p) => p.permissionKey),
});

const toResponse = (m: MemberRow): MemberResponse => ({
  id: m.id,
  status: m.status,
  email: m.invitedEmail,
  user: m.user ? { id: m.user.id, fullName: m.user.fullName } : null,
  role: { id: m.role.id, key: m.role.key, name: m.role.name },
  allEvents: m.allEvents,
  eventIds: m.events.map((e) => e.eventId),
  inviteExpiresAt: m.inviteExpiresAt?.toISOString() ?? null,
  acceptedAt: m.acceptedAt?.toISOString() ?? null,
  createdAt: m.createdAt.toISOString(),
});

const alreadyMember = () =>
  new ApiError('BUSINESS_RULE', 'Esta pessoa já faz parte da organização.', [
    { path: 'email', code: 'ALREADY_MEMBER', message: 'Esta pessoa já faz parte da organização.' },
  ]);

/** Equipe: listagem, convite, troca de papel e revogação (RBAC §4.2; API §5.1). */
@Injectable()
export class MembersService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    @Inject(RATE_LIMIT_STORE) private readonly limits: RateLimitStore,
  ) {}

  async list(actor: ActorContext): Promise<MemberResponse[]> {
    const rows = await this.db.client().membership.findMany({
      where: { organizationId: actor.organizationId, status: { in: ['ACTIVE', 'INVITED'] } },
      select: memberSelect,
      orderBy: [{ status: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(toResponse);
  }

  async invite(actor: ActorContext, input: InviteMemberRequest, meta: RequestMeta): Promise<MemberResponse> {
    await enforceLimit(this.limits, `invite:user:${actor.userId}`, 30, HOUR_S);
    await enforceLimit(this.limits, `invite:org:${actor.organizationId}`, 200, 24 * HOUR_S);
    const tx = this.db.client();
    const role = await this.loadRole(tx, input.roleId);
    assertOwnerRoleChange(actor, role);
    assertNoEscalation(actor, role.permissions);
    assertScopeFits(role, input.allEvents);
    await this.assertEventsExist(tx, input.allEvents ? [] : input.eventIds);

    const existing = await tx.membership.findFirst({
      where: { invitedEmail: input.email, status: { in: ['ACTIVE', 'INVITED'] } },
      select: memberSelect,
    });
    if (existing?.status === 'ACTIVE') throw alreadyMember();
    // Convite pendente para o mesmo e-mail: vale como reenvio (novo token, papel e prazo); o anterior deixa de valer.
    if (existing) assertCanManageMember(actor, { userId: null, role: roleOf(existing.role) });

    const token = `${actor.organizationId}.${randomToken()}`;
    const data = {
      roleId: role.id,
      allEvents: input.allEvents,
      inviteTokenHash: hashToken(token),
      inviteExpiresAt: new Date(Date.now() + INVITATION_TTL_MS),
      invitedById: actor.userId,
    };
    const membershipId = existing?.id ?? uuidv7();
    if (existing) {
      await tx.membership.update({
        where: { id: existing.id },
        data: { ...data, permissionsVersion: { increment: 1 } },
      });
      await tx.membershipEvent.deleteMany({ where: { membershipId } });
    } else {
      await tx.membership.create({
        data: {
          id: membershipId,
          organizationId: actor.organizationId,
          invitedEmail: input.email,
          status: 'INVITED',
          ...data,
        },
      });
    }
    if (!input.allEvents) {
      await tx.membershipEvent.createMany({
        data: input.eventIds.map((eventId) => ({
          organizationId: actor.organizationId,
          membershipId,
          eventId,
        })),
      });
    }

    const [org, inviter] = await Promise.all([
      tx.organization.findUniqueOrThrow({ where: { id: actor.organizationId }, select: { tradeName: true } }),
      tx.user.findUniqueOrThrow({ where: { id: actor.userId }, select: { fullName: true } }),
    ]);
    await this.outbox.enqueueOrganizationEmail(tx, actor.organizationId, {
      template: 'organization_invitation',
      recipient: input.email,
      data: {
        organizationName: org.tradeName,
        inviterName: inviter.fullName,
        roleName: role.name,
        expiresAt: data.inviteExpiresAt.toISOString(),
      },
      secrets: { token },
    });
    await this.audit.record(tx, {
      organizationId: actor.organizationId,
      action: 'members.invite',
      actorType: 'USER',
      actorId: actor.userId,
      entityType: 'membership',
      entityId: membershipId,
      metadata: {
        role: role.key,
        allEvents: input.allEvents,
        eventIds: input.allEvents ? [] : input.eventIds,
        resent: !!existing,
      },
      ip: meta.ip,
      requestId: meta.requestId,
    });
    return toResponse(
      await tx.membership.findUniqueOrThrow({ where: { id: membershipId }, select: memberSelect }),
    );
  }

  async update(
    actor: ActorContext,
    membershipId: string,
    input: UpdateMemberRequest,
    meta: RequestMeta,
  ): Promise<MemberResponse> {
    const tx = this.db.client();
    const target = await this.loadLive(tx, membershipId);
    const currentRole = roleOf(target.role);
    assertCanManageMember(actor, { userId: target.userId, role: currentRole });

    const nextRole =
      input.roleId && input.roleId !== currentRole.id ? await this.loadRole(tx, input.roleId) : currentRole;
    if (nextRole !== currentRole) {
      assertOwnerRoleChange(actor, nextRole);
      assertNoEscalation(actor, nextRole.permissions);
    }
    const allEvents = input.allEvents ?? target.allEvents;
    const eventIds = allEvents ? [] : (input.eventIds ?? target.events.map((e) => e.eventId));
    assertScopeFits(nextRole, allEvents);
    await this.assertEventsExist(tx, input.eventIds && !allEvents ? input.eventIds : []);
    if (target.status === 'ACTIVE' && isOwnerRole(currentRole) && !isOwnerRole(nextRole)) {
      assertKeepsAnOwner((await this.activeOwners(tx, actor.organizationId)) - 1);
    }

    await tx.membership.update({
      where: { id: membershipId },
      data: { roleId: nextRole.id, allEvents, permissionsVersion: { increment: 1 } },
    });
    await tx.membershipEvent.deleteMany({ where: { membershipId } });
    if (!allEvents) {
      await tx.membershipEvent.createMany({
        data: eventIds.map((eventId) => ({ organizationId: actor.organizationId, membershipId, eventId })),
      });
    }
    await this.audit.record(tx, {
      organizationId: actor.organizationId,
      action: 'members.update_role',
      actorType: 'USER',
      actorId: actor.userId,
      entityType: 'membership',
      entityId: membershipId,
      metadata: {
        before: {
          role: currentRole.key,
          allEvents: target.allEvents,
          eventIds: target.events.map((e) => e.eventId),
        },
        after: { role: nextRole.key, allEvents, eventIds },
      },
      ip: meta.ip,
      requestId: meta.requestId,
    });
    return toResponse(
      await tx.membership.findUniqueOrThrow({ where: { id: membershipId }, select: memberSelect }),
    );
  }

  /** Revoga a membership (ou cancela o convite). A próxima requisição da pessoa já recebe 404 (R7). */
  async revoke(actor: ActorContext, membershipId: string, meta: RequestMeta): Promise<void> {
    const tx = this.db.client();
    const target = await this.loadLive(tx, membershipId);
    const role = roleOf(target.role);
    assertCanManageMember(actor, { userId: target.userId, role });
    if (target.status === 'ACTIVE' && isOwnerRole(role)) {
      assertKeepsAnOwner((await this.activeOwners(tx, actor.organizationId)) - 1);
    }
    await tx.membership.update({
      where: { id: membershipId },
      data: {
        status: 'REVOKED',
        revokedAt: new Date(),
        inviteTokenHash: null,
        inviteExpiresAt: null,
        permissionsVersion: { increment: 1 },
      },
    });
    await this.audit.record(tx, {
      organizationId: actor.organizationId,
      action: target.status === 'INVITED' ? 'members.cancel_invitation' : 'members.revoke',
      actorType: 'USER',
      actorId: actor.userId,
      entityType: 'membership',
      entityId: membershipId,
      metadata: { role: role.key, userId: target.userId },
      ip: meta.ip,
      requestId: meta.requestId,
    });
  }

  private async loadLive(tx: Prisma.TransactionClient, membershipId: string): Promise<MemberRow> {
    const row = isUuid(membershipId)
      ? await tx.membership.findFirst({
          where: { id: membershipId, status: { in: ['ACTIVE', 'INVITED'] } },
          select: memberSelect,
        })
      : null;
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  private async loadRole(tx: Prisma.TransactionClient, roleId: string): Promise<RoleLike & { name: string }> {
    const role = await tx.role.findFirst({
      where: { id: roleId, deletedAt: null },
      select: {
        id: true,
        key: true,
        name: true,
        isSystem: true,
        permissions: { select: { permissionKey: true } },
      },
    });
    if (!role) {
      throw new ApiError('BUSINESS_RULE', 'Papel inexistente.', [
        { path: 'roleId', code: 'ROLE_NOT_FOUND', message: 'Papel inexistente.' },
      ]);
    }
    return { ...role, permissions: role.permissions.map((p) => p.permissionKey) };
  }

  private async assertEventsExist(tx: Prisma.TransactionClient, eventIds: readonly string[]): Promise<void> {
    if (eventIds.length === 0) return;
    const unique = [...new Set(eventIds)];
    const found = await tx.event.count({ where: { id: { in: unique } } });
    if (found !== unique.length) {
      throw new ApiError('BUSINESS_RULE', 'Evento inexistente.', [
        { path: 'eventIds', code: 'EVENT_NOT_FOUND', message: 'Algum dos eventos escolhidos não existe.' },
      ]);
    }
  }

  private activeOwners(tx: Prisma.TransactionClient, organizationId: string): Promise<number> {
    return tx.membership.count({
      where: { organizationId, status: 'ACTIVE', role: { key: 'owner', isSystem: true } },
    });
  }
}

/** Aceite de convite pela pessoa convidada (R6), fora do contexto de organização da rota. */
@Injectable()
export class InvitationsService {
  constructor(
    private readonly db: TenantDb,
    private readonly audit: AuditService,
    @Inject(RATE_LIMIT_STORE) private readonly limits: RateLimitStore,
  ) {}

  async accept(
    userId: string,
    token: string,
    meta: RequestMeta,
  ): Promise<{ organization: { slug: string; tradeName: string } }> {
    await enforceLimit(this.limits, `invite-accept:user:${userId}`, 20, HOUR_S);
    // O token carrega o id da organização: dá para abrir a transação com o contexto dela sem consultar fora da RLS.
    const organizationId = token.slice(0, token.indexOf('.'));
    const invalid = () => new ApiError('TOKEN_INVALID', 'Convite inválido, expirado ou já usado.');
    if (!isUuid(organizationId)) throw invalid();

    try {
      return await this.db.run({ organizationId, userId }, async (tx) => {
        const invitation = await tx.membership.findFirst({
          where: {
            inviteTokenHash: hashToken(token),
            status: 'INVITED',
            inviteExpiresAt: { gt: new Date() },
          },
          select: { id: true, invitedEmail: true, organization: { select: { slug: true, tradeName: true } } },
        });
        if (!invitation) throw invalid();
        const user = await tx.user.findUniqueOrThrow({
          where: { id: userId },
          select: { email: true, emailVerifiedAt: true },
        });
        // R6: só a pessoa dona do e-mail convidado, com o e-mail verificado.
        if (!user.emailVerifiedAt || user.email !== invitation.invitedEmail) {
          throw new ApiError(
            'TOKEN_INVALID',
            'Este convite foi enviado para outro e-mail. Entre com a conta convidada.',
          );
        }
        await tx.membership.update({
          where: { id: invitation.id },
          data: {
            status: 'ACTIVE',
            userId,
            acceptedAt: new Date(),
            inviteTokenHash: null,
            inviteExpiresAt: null,
            permissionsVersion: { increment: 1 },
          },
        });
        await this.audit.record(tx, {
          organizationId,
          action: 'members.accept_invitation',
          actorType: 'USER',
          actorId: userId,
          entityType: 'membership',
          entityId: invitation.id,
          ip: meta.ip,
          requestId: meta.requestId,
        });
        return { organization: invitation.organization };
      });
    } catch (error) {
      if (uniqueViolation(error)) throw alreadyMember();
      throw error;
    }
  }
}
