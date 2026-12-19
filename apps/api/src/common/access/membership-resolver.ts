import { Inject, Injectable, Logger } from '@nestjs/common';
import { isPermissionKey, type PermissionKey } from '@crm/shared-types';
import type { Redis } from 'ioredis';
import { PrismaService } from '../../database/prisma.service';
import { REDIS } from '../security/security.module';
import { redisReady } from '../security/redis-ready';

/** O que não muda entre requisições enquanto `permissions_version` for o mesmo (RBAC §9.3). */
export interface RoleGrant {
  role: { id: string; key: string; name: string; isSystem: boolean };
  rolePermissions: PermissionKey[];
  allEvents: boolean;
  eventIds: string[];
}

export interface ResolvedMembership extends RoleGrant {
  membershipId: string;
  permissionsVersion: number;
  organization: { id: string; slug: string; status: 'PENDING_VERIFICATION' | 'VERIFIED' | 'SUSPENDED' };
}

const CACHE_TTL_S = 600;
const cacheKey = (membershipId: string, version: number) => `crm:perm:${membershipId}:${version}`;

/**
 * Resolve a membership ativa de um usuário numa organização pelo slug da rota (TenantGuard, RBAC §9.1).
 *
 * A cada requisição: uma consulta curta confere que a membership está ATIVA e lê `permissions_version`
 * (revogar ou trocar papel vale na próxima requisição, R7). Papel, permissões e eventos ficam no Redis por
 * versão; mudou a versão, a chave muda. Redis fora → lê do banco (nunca concede por falta de cache).
 */
@Injectable()
export class MembershipResolver {
  private readonly logger = new Logger(MembershipResolver.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(REDIS) private readonly redis: Redis,
  ) {}

  async resolve(userId: string, slug: string): Promise<ResolvedMembership | null> {
    return this.prisma.$transaction(async (tx) => {
      // Sem organização ativa: as políticas own_memberships e member_organizations mostram só o que é desta pessoa.
      await tx.$queryRaw`SELECT set_config('app.user_id', ${userId}, true), set_config('app.organization_id', '', true)`;
      const membership = await tx.membership.findFirst({
        where: { userId, status: 'ACTIVE', organization: { slug } },
        select: {
          id: true,
          permissionsVersion: true,
          organization: { select: { id: true, slug: true, status: true } },
        },
      });
      if (!membership) return null;

      let grant = await this.readCache(membership.id, membership.permissionsVersion);
      if (!grant) {
        await tx.$queryRaw`SELECT set_config('app.organization_id', ${membership.organization.id}, true)`;
        const full = await tx.membership.findUniqueOrThrow({
          where: { id: membership.id },
          select: {
            allEvents: true,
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
          },
        });
        grant = {
          role: { id: full.role.id, key: full.role.key, name: full.role.name, isSystem: full.role.isSystem },
          rolePermissions: full.role.permissions.map((p) => p.permissionKey).filter(isPermissionKey),
          allEvents: full.allEvents,
          eventIds: full.allEvents ? [] : full.events.map((e) => e.eventId),
        };
        await this.writeCache(membership.id, membership.permissionsVersion, grant);
      }
      return {
        ...grant,
        membershipId: membership.id,
        permissionsVersion: membership.permissionsVersion,
        organization: membership.organization,
      };
    });
  }

  private async readCache(membershipId: string, version: number): Promise<RoleGrant | null> {
    try {
      await redisReady(this.redis);
      const raw = await this.redis.get(cacheKey(membershipId, version));
      return raw ? (JSON.parse(raw) as RoleGrant) : null;
    } catch (error) {
      this.logger.warn({ err: error }, 'Cache de permissões indisponível; lendo do banco');
      return null;
    }
  }

  private async writeCache(membershipId: string, version: number, grant: RoleGrant): Promise<void> {
    try {
      await redisReady(this.redis);
      await this.redis.set(cacheKey(membershipId, version), JSON.stringify(grant), 'EX', CACHE_TTL_S);
    } catch {
      // Sem cache, a próxima requisição lê do banco de novo.
    }
  }
}
