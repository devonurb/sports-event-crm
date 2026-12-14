import { Injectable } from '@nestjs/common';
import { hashToken, randomToken } from '@crm/crypto';
import { uuidv7 } from '@crm/shared-types';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service';

/** API §3.1: 12 h deslizantes, máximo 7 dias. Sessão parcial (falta o MFA) vale 10 min e não desliza. */
export const SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
export const SESSION_MAX_MS = 7 * 24 * 60 * 60 * 1000;
export const PARTIAL_SESSION_MS = 10 * 60 * 1000;
/** RBAC §6: ações marcadas exigem MFA verificado nos últimos 10 minutos. */
export const STEP_UP_WINDOW_MS = 10 * 60 * 1000;
/** Evita uma escrita por requisição: o deslizamento só grava se a última atividade tiver mais de 1 min. */
const TOUCH_EVERY_MS = 60 * 1000;

export const SESSION_COOKIE = '__Host-sid';

export interface AuthContext {
  sessionId: string;
  userId: string;
  email: string;
  mfaEnabled: boolean;
  mfaVerifiedAt: Date | null;
  /** Senha conferida, falta o segundo fator. Só acessa o que for marcado `allowPartial`. */
  partial: boolean;
}

export interface ClientInfo {
  ip: string | null;
  userAgent: string | null;
}

@Injectable()
export class SessionService {
  constructor(private readonly prisma: PrismaService) {}

  /** Cria a sessão e devolve o token (só vai no cookie; o banco guarda o hash). */
  async create(
    tx: Prisma.TransactionClient,
    userId: string,
    partial: boolean,
    client: ClientInfo,
    now = new Date(),
  ): Promise<{ id: string; token: string }> {
    const token = randomToken(32);
    const id = uuidv7();
    await tx.session.create({
      data: {
        id,
        userId,
        tokenHash: hashToken(token),
        ip: client.ip,
        userAgent: client.userAgent?.slice(0, 255) ?? null,
        expiresAt: new Date(now.getTime() + (partial ? PARTIAL_SESSION_MS : SESSION_IDLE_MS)),
        lastSeenAt: now,
        createdAt: now,
        mfaVerifiedAt: null,
      },
    });
    return { id, token };
  }

  /** Resolve o cookie; sessão revogada, expirada ou além do máximo é ignorada (vira requisição anônima). */
  async resolve(token: string | undefined, now = new Date()): Promise<AuthContext | null> {
    if (!token || token.length > 100) return null;
    const session = await this.prisma.session.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: { select: { email: true, mfaEnabledAt: true } } },
    });
    if (!session || session.revokedAt) return null;
    const hardLimit = session.createdAt.getTime() + SESSION_MAX_MS;
    if (session.expiresAt.getTime() <= now.getTime() || hardLimit <= now.getTime()) return null;

    const mfaEnabled = session.user.mfaEnabledAt !== null;
    const partial = mfaEnabled && session.mfaVerifiedAt === null;

    if (!partial && now.getTime() - session.lastSeenAt.getTime() > TOUCH_EVERY_MS) {
      await this.prisma.session.updateMany({
        where: { id: session.id, revokedAt: null },
        data: {
          lastSeenAt: now,
          expiresAt: new Date(Math.min(now.getTime() + SESSION_IDLE_MS, hardLimit)),
        },
      });
    }

    return {
      sessionId: session.id,
      userId: session.userId,
      email: session.user.email,
      mfaEnabled,
      mfaVerifiedAt: session.mfaVerifiedAt,
      partial,
    };
  }

  async markMfaVerified(tx: Prisma.TransactionClient, sessionId: string, now = new Date()): Promise<void> {
    const session = await tx.session.findUniqueOrThrow({ where: { id: sessionId } });
    await tx.session.update({
      where: { id: sessionId },
      data: {
        mfaVerifiedAt: now,
        lastSeenAt: now,
        expiresAt: new Date(
          Math.min(now.getTime() + SESSION_IDLE_MS, session.createdAt.getTime() + SESSION_MAX_MS),
        ),
      },
    });
  }

  async revoke(tx: Prisma.TransactionClient, sessionId: string, now = new Date()): Promise<void> {
    await tx.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: now } });
  }

  async revokeAllForUser(tx: Prisma.TransactionClient, userId: string, now = new Date()): Promise<number> {
    const { count } = await tx.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now },
    });
    return count;
  }
}
