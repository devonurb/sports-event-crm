import { Injectable } from '@nestjs/common';
import { uuidv7 } from '@crm/shared-types';
import type { Prisma } from '@prisma/client';
import { redactDeep } from '../logging/redact';

export type ActorType = 'USER' | 'ATHLETE' | 'SYSTEM' | 'SUPERADMIN_SUPPORT';

export interface AuditEntry {
  action: string;
  actorType: ActorType;
  actorId: string | null;
  entityType: string;
  entityId?: string | null;
  /** Nulo = evento de plataforma (só gravável sem organização ativa; migração roles_and_rls). */
  organizationId?: string | null;
  metadata?: Record<string, unknown>;
  ip?: string | null;
  requestId?: string | null;
}

/**
 * Auditoria somente-inserção (RBAC §10). Grava na transação de quem chama, para o registro existir se e
 * somente se a ação existiu. `metadata` passa pela mesma redação dos logs: nada de e-mail, token ou senha.
 * Usa INSERT sem RETURNING (`createMany`): a aplicação não tem permissão de leitura da auditoria de plataforma.
 */
@Injectable()
export class AuditService {
  async record(tx: Prisma.TransactionClient, entry: AuditEntry): Promise<void> {
    await tx.auditLog.createMany({
      data: [
        {
          id: uuidv7(),
          organizationId: entry.organizationId ?? null,
          actorType: entry.actorType,
          actorId: entry.actorId,
          action: entry.action,
          entityType: entry.entityType,
          entityId: entry.entityId ?? null,
          metadata: entry.metadata ? (redactDeep(entry.metadata) as Prisma.InputJsonValue) : undefined,
          ip: entry.ip ?? null,
          requestId: entry.requestId ?? null,
        },
      ],
    });
  }
}
