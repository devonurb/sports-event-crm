import { Inject, Injectable } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import {
  DEFAULT_ROLES,
  DPA_VERSION,
  OWNER_ROLE_KEY,
  maskDocument,
  permissionsNeedingMfa,
  uuidv7,
} from '@crm/shared-types';
import type {
  CreateOrganizationRequest,
  OrganizationMeResponse,
  OrganizationResponse,
  UpdateOrganizationRequest,
} from '@crm/validation';
import type { Organization, Prisma } from '@prisma/client';
import type { ActorContext } from '../../common/access/actor';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { RATE_LIMIT_STORE, enforceLimit, type RateLimitStore } from '../../common/security/rate-limit';
import { TenantDb } from '../../database/tenant-db';
import type { RequestMeta } from '../identity/request-context';
import { DataKeyService } from './data-keys.service';
import { DocumentHasher } from './document-hasher';
import { uniqueViolation } from './prisma-errors';

const DOCUMENT_COLUMN = 'organizations.document';
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const DAY_S = 86_400;

const randomCode = () =>
  Array.from({ length: 6 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');

/** Organizações: cadastro com aceite do DPA, dados, `me` (RBAC §9.4). */
@Injectable()
export class OrganizationsService {
  constructor(
    private readonly db: TenantDb,
    private readonly keys: DataKeyService,
    private readonly hasher: DocumentHasher,
    private readonly audit: AuditService,
    @Inject(RATE_LIMIT_STORE) private readonly limits: RateLimitStore,
  ) {}

  /**
   * Cria a organização, a chave de dados, os papéis padrão e a membership de Proprietário de quem cria
   * (PRD RF01, RF04; SECURITY-LGPD §2 e §7.1). Tudo numa transação com o contexto da nova organização.
   */
  private async conflictOf(slug: string, documentHash: string, codePrefix: string): Promise<string | null> {
    const rows = await this.db.run(
      { organizationId: null, userId: null },
      (tx) => tx.$queryRaw<{ field: string | null }[]>`
        SELECT crm_organization_conflict(${slug}, ${documentHash}, ${codePrefix}) AS field`,
    );
    return rows[0]?.field ?? null;
  }

  async create(
    userId: string,
    input: CreateOrganizationRequest,
    meta: RequestMeta,
  ): Promise<OrganizationResponse> {
    await enforceLimit(this.limits, `org-create:user:${userId}`, 5, DAY_S);
    const organizationId = uuidv7();
    const { hash, version } = this.hasher.hash(input.document);
    const dataKey = await this.keys.create(organizationId);
    const documentEnc = this.keys.encrypt(dataKey.key, organizationId, DOCUMENT_COLUMN, input.document);

    for (let attempt = 0; ; attempt++) {
      const codePrefix = randomCode();
      try {
        const org = await this.db.run({ organizationId, userId }, async (tx) => {
          const user = await tx.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true } });
          const created = await tx.organization.create({
            data: {
              id: organizationId,
              slug: input.slug,
              type: input.type,
              legalName: input.legalName,
              tradeName: input.tradeName,
              documentEnc: new Uint8Array(documentEnc),
              documentHash: hash,
              documentHashKeyVersion: version,
              dataKeyCiphertext: new Uint8Array(dataKey.wrapped),
              codePrefix,
              contactEmail: input.contactEmail,
              contactPhone: input.contactPhone ?? null,
              dpaVersion: DPA_VERSION,
              dpaAcceptedAt: new Date(),
            },
          });
          const ownerRoleId = await this.createDefaultRoles(tx, organizationId);
          await tx.membership.create({
            data: {
              id: uuidv7(),
              organizationId,
              userId,
              roleId: ownerRoleId,
              invitedEmail: user.email,
              status: 'ACTIVE',
              acceptedAt: new Date(),
            },
          });
          await this.audit.record(tx, {
            organizationId,
            action: 'organization.create',
            actorType: 'USER',
            actorId: userId,
            entityType: 'organization',
            entityId: organizationId,
            metadata: { slug: input.slug, type: input.type, dpaVersion: DPA_VERSION },
            ip: meta.ip,
            requestId: meta.requestId,
          });
          return created;
        });
        return this.toResponse(org, input.document);
      } catch (error) {
        let target = uniqueViolation(error);
        if (target !== null && !/slug|document_hash|code_prefix/.test(target)) {
          // Com RLS o Postgres omite o detalhe da violação; a função diz qual campo conflitou (ver migração).
          target = await this.conflictOf(input.slug, hash, codePrefix);
        }
        if (target?.includes('slug')) {
          throw new ApiError('BUSINESS_RULE', 'Este endereço já está em uso.', [
            { path: 'slug', code: 'SLUG_TAKEN', message: 'Este endereço já está em uso. Escolha outro.' },
          ]);
        }
        if (target?.includes('document_hash')) {
          throw new ApiError('BUSINESS_RULE', 'Já existe uma organização com este documento.', [
            {
              path: 'document',
              code: 'ORGANIZATION_EXISTS',
              message: 'Já existe uma organização com este documento. Peça um convite a quem a administra.',
            },
          ]);
        }
        if (target?.includes('code_prefix') && attempt < 3) continue;
        throw error;
      }
    }
  }

  /** Papéis padrão do RBAC §4.1; devolve o id do Proprietário. */
  private async createDefaultRoles(tx: Prisma.TransactionClient, organizationId: string): Promise<string> {
    const roles = DEFAULT_ROLES.map((def) => ({ def, id: uuidv7() }));
    await tx.role.createMany({
      data: roles.map(({ def, id }) => ({
        id,
        organizationId,
        key: def.key,
        name: def.name,
        isSystem: true,
      })),
    });
    await tx.rolePermission.createMany({
      data: roles.flatMap(({ def, id }) =>
        def.permissions.map((permissionKey) => ({ organizationId, roleId: id, permissionKey })),
      ),
    });
    return roles.find((r) => r.def.key === OWNER_ROLE_KEY)!.id;
  }

  async get(actor: ActorContext): Promise<OrganizationResponse> {
    const org = await this.db
      .client()
      .organization.findUniqueOrThrow({ where: { id: actor.organizationId } });
    return this.toResponse(org, await this.document(org));
  }

  async update(
    actor: ActorContext,
    input: UpdateOrganizationRequest,
    expectedVersion: number,
    meta: RequestMeta,
  ): Promise<OrganizationResponse> {
    const tx = this.db.client();
    const { count } = await tx.organization.updateMany({
      where: { id: actor.organizationId, version: expectedVersion },
      data: { ...input, version: { increment: 1 } },
    });
    if (count === 0) throw new ApiError('PRECONDITION_FAILED');
    await this.audit.record(tx, {
      organizationId: actor.organizationId,
      action: 'organization.update',
      actorType: 'USER',
      actorId: actor.userId,
      entityType: 'organization',
      entityId: actor.organizationId,
      metadata: { fields: Object.keys(input) },
      ip: meta.ip,
      requestId: meta.requestId,
    });
    return this.get(actor);
  }

  async me(actor: ActorContext): Promise<OrganizationMeResponse> {
    const org = await this.db.client().organization.findUniqueOrThrow({
      where: { id: actor.organizationId },
      select: { id: true, slug: true, tradeName: true, status: true },
    });
    return {
      organization: org,
      membershipId: actor.membershipId,
      role: { id: actor.role.id, key: actor.role.key, name: actor.role.name },
      permissions: [...actor.permissions],
      permissionsNeedingMfa: actor.mfaEnabled ? [] : permissionsNeedingMfa(actor.rolePermissions),
      eventScope: actor.eventScope.all
        ? { all: true }
        : { all: false, eventIds: [...actor.eventScope.eventIds] },
      mfa: { enabled: actor.mfaEnabled, verifiedAt: actor.mfaVerifiedAt?.toISOString() ?? null },
    };
  }

  private async document(org: Organization): Promise<string> {
    const key = await this.keys.key(org.id, org.dataKeyCiphertext);
    return this.keys.decrypt(key, org.id, DOCUMENT_COLUMN, org.documentEnc);
  }

  private toResponse(org: Organization, document: string): OrganizationResponse {
    return {
      id: org.id,
      slug: org.slug,
      type: org.type,
      legalName: org.legalName,
      tradeName: org.tradeName,
      documentMasked: maskDocument(document),
      contactEmail: org.contactEmail,
      contactPhone: org.contactPhone,
      status: org.status,
      dpaVersion: org.dpaVersion,
      dpaAcceptedAt: org.dpaAcceptedAt?.toISOString() ?? null,
      version: org.version,
      createdAt: org.createdAt.toISOString(),
    };
  }
}
