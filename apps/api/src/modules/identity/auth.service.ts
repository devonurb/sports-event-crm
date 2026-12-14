import { Inject, Injectable } from '@nestjs/common';
import { hashToken, randomToken } from '@crm/crypto';
import { uuidv7 } from '@crm/shared-types';
import type { LoginRequest, ResetPasswordRequest, SignupRequest } from '@crm/validation';
import type { Prisma, UserTokenPurpose } from '@prisma/client';
import { createHmac } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { OutboxService } from '../../common/notifications/outbox.service';
import { RATE_LIMIT_STORE, enforceLimit, type RateLimitStore } from '../../common/security/rate-limit';
import { ENV, type Env } from '../../config/env';
import { TenantDb } from '../../database/tenant-db';
import { LoginThrottle } from './login-throttle';
import { PasswordService } from './password.service';
import type { RequestMeta } from './request-context';
import { SessionService } from './session.service';

const EMAIL_VERIFICATION_MS = 24 * 60 * 60 * 1000;
const PASSWORD_RESET_MS = 60 * 60 * 1000;
const HOUR_S = 3600;

const firstName = (fullName: string) => fullName.trim().split(/\s+/)[0] ?? '';

export interface LoginResult {
  sessionId: string;
  sessionToken: string;
  mfaRequired: boolean;
}

/**
 * Cadastro, verificação de e-mail, login e recuperação de senha (API §3.1; SECURITY-LGPD §7.2).
 * Respostas que poderiam revelar se um e-mail tem conta (cadastro, reenvio, esqueci a senha) são sempre iguais.
 */
@Injectable()
export class AuthService {
  constructor(
    private readonly db: TenantDb,
    private readonly passwords: PasswordService,
    private readonly sessions: SessionService,
    private readonly throttle: LoginThrottle,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    @Inject(RATE_LIMIT_STORE) private readonly limits: RateLimitStore,
    @Inject(ENV) private readonly env: Env,
  ) {}

  /** Chave de limite sem o e-mail em claro. */
  private emailKey(email: string): string {
    return createHmac('sha256', this.env.CSRF_SECRET).update(`email:${email}`).digest('base64url');
  }

  async signup(input: SignupRequest, meta: RequestMeta): Promise<void> {
    await enforceLimit(this.limits, `signup:ip:${meta.ip}`, 10, HOUR_S);
    await this.passwords.assertNotBreached(input.password, 'password');
    // O hash é calculado sempre, exista ou não a conta: o tempo de resposta não revela cadastro.
    const passwordHash = await this.passwords.hash(input.password);

    await this.db.run({ organizationId: null, userId: null }, async (tx) => {
      const existing = await tx.user.findUnique({
        where: { email: input.email },
        select: { id: true, fullName: true },
      });
      if (existing) {
        await this.outbox.enqueuePlatformEmail(tx, {
          template: 'account_exists',
          recipient: input.email,
          data: { firstName: firstName(existing.fullName) },
        });
        return;
      }
      const userId = uuidv7();
      await tx.user.create({
        data: {
          id: userId,
          email: input.email,
          passwordHash,
          fullName: input.fullName,
          mfaRecoveryCodes: [],
        },
      });
      const token = await this.issueToken(tx, userId, 'EMAIL_VERIFICATION', EMAIL_VERIFICATION_MS);
      await this.outbox.enqueuePlatformEmail(tx, {
        template: 'email_verification',
        recipient: input.email,
        data: { firstName: firstName(input.fullName) },
        secrets: { token },
      });
      await this.audit.record(tx, {
        action: 'auth.signup',
        actorType: 'USER',
        actorId: userId,
        entityType: 'user',
        entityId: userId,
        ip: meta.ip,
        requestId: meta.requestId,
      });
    });
  }

  async verifyEmail(token: string, meta: RequestMeta): Promise<void> {
    await enforceLimit(this.limits, `token:ip:${meta.ip}`, 30, HOUR_S);
    await this.db.run({ organizationId: null, userId: null }, async (tx) => {
      const userId = await this.consumeToken(tx, token, 'EMAIL_VERIFICATION');
      await tx.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
      await this.audit.record(tx, {
        action: 'auth.email_verified',
        actorType: 'USER',
        actorId: userId,
        entityType: 'user',
        entityId: userId,
        ip: meta.ip,
        requestId: meta.requestId,
      });
    });
  }

  async resendVerification(email: string, meta: RequestMeta): Promise<void> {
    await enforceLimit(this.limits, `resend:ip:${meta.ip}`, 20, HOUR_S);
    await enforceLimit(this.limits, `resend:email:${this.emailKey(email)}`, 3, HOUR_S);
    await this.db.run({ organizationId: null, userId: null }, async (tx) => {
      const user = await tx.user.findUnique({ where: { email } });
      if (!user || user.emailVerifiedAt) return;
      const token = await this.issueToken(tx, user.id, 'EMAIL_VERIFICATION', EMAIL_VERIFICATION_MS);
      await this.outbox.enqueuePlatformEmail(tx, {
        template: 'email_verification',
        recipient: user.email,
        data: { firstName: firstName(user.fullName) },
        secrets: { token },
      });
    });
  }

  async login(input: LoginRequest, meta: RequestMeta): Promise<LoginResult> {
    const ip = meta.ip ?? 'desconhecido';
    await this.throttle.assertAllowed(input.email, ip);

    const user = await this.db.run({ organizationId: null, userId: null }, (tx) =>
      tx.user.findUnique({ where: { email: input.email } }),
    );
    const valid = await this.passwords.verify(user?.passwordHash ?? null, input.password);

    if (!user || !valid) {
      await this.throttle.recordFailure(input.email, ip);
      await this.db.run({ organizationId: null, userId: null }, (tx) =>
        this.audit.record(tx, {
          action: 'auth.login_failed',
          actorType: 'USER',
          actorId: user?.id ?? null,
          entityType: 'user',
          entityId: user?.id ?? null,
          // Sem o e-mail: para correlacionar tentativas basta o HMAC.
          metadata: { emailKey: this.emailKey(input.email), knownAccount: Boolean(user) },
          ip: meta.ip,
          requestId: meta.requestId,
        }),
      );
      throw new ApiError('INVALID_CREDENTIALS');
    }

    await this.throttle.recordSuccess(input.email, ip);
    if (!user.emailVerifiedAt) throw new ApiError('EMAIL_NOT_VERIFIED');

    const mfaRequired = user.mfaEnabledAt !== null;
    const rehash = this.passwords.needsRehash(user.passwordHash)
      ? await this.passwords.hash(input.password)
      : null;

    return this.db.run({ organizationId: null, userId: user.id }, async (tx) => {
      if (rehash) await tx.user.update({ where: { id: user.id }, data: { passwordHash: rehash } });
      const session = await this.sessions.create(tx, user.id, mfaRequired, meta);
      await this.audit.record(tx, {
        action: mfaRequired ? 'auth.login_password_ok' : 'auth.login',
        actorType: 'USER',
        actorId: user.id,
        entityType: 'session',
        entityId: session.id,
        ip: meta.ip,
        requestId: meta.requestId,
      });
      return { sessionId: session.id, sessionToken: session.token, mfaRequired };
    });
  }

  async logout(sessionId: string, userId: string, meta: RequestMeta): Promise<void> {
    await this.db.run({ organizationId: null, userId }, async (tx) => {
      await this.sessions.revoke(tx, sessionId);
      await this.audit.record(tx, {
        action: 'auth.logout',
        actorType: 'USER',
        actorId: userId,
        entityType: 'session',
        entityId: sessionId,
        ip: meta.ip,
        requestId: meta.requestId,
      });
    });
  }

  /** Sempre "aceito" para quem chama; o e-mail só sai se a conta existir. */
  async forgotPassword(email: string, meta: RequestMeta): Promise<void> {
    await enforceLimit(this.limits, `forgot:ip:${meta.ip}`, 20, HOUR_S);
    await enforceLimit(this.limits, `forgot:email:${this.emailKey(email)}`, 3, HOUR_S);
    await this.db.run({ organizationId: null, userId: null }, async (tx) => {
      const user = await tx.user.findUnique({ where: { email } });
      if (!user) return;
      const token = await this.issueToken(tx, user.id, 'PASSWORD_RESET', PASSWORD_RESET_MS);
      await this.outbox.enqueuePlatformEmail(tx, {
        template: 'password_reset',
        recipient: user.email,
        data: { firstName: firstName(user.fullName) },
        secrets: { token },
      });
      await this.audit.record(tx, {
        action: 'auth.password_reset_requested',
        actorType: 'USER',
        actorId: null,
        entityType: 'user',
        entityId: user.id,
        ip: meta.ip,
        requestId: meta.requestId,
      });
    });
  }

  /** Troca a senha, encerra todas as sessões e derruba os bloqueios de login da conta. */
  async resetPassword(input: ResetPasswordRequest, meta: RequestMeta): Promise<void> {
    await enforceLimit(this.limits, `token:ip:${meta.ip}`, 30, HOUR_S);
    await this.passwords.assertNotBreached(input.newPassword, 'newPassword');
    const passwordHash = await this.passwords.hash(input.newPassword);

    const email = await this.db.run({ organizationId: null, userId: null }, async (tx) => {
      const userId = await this.consumeToken(tx, input.token, 'PASSWORD_RESET');
      const now = new Date();
      const current = await tx.user.findUniqueOrThrow({
        where: { id: userId },
        select: { emailVerifiedAt: true },
      });
      const user = await tx.user.update({
        where: { id: userId },
        // Quem recebeu o link provou acesso ao e-mail.
        data: { passwordHash, emailVerifiedAt: current.emailVerifiedAt ?? now },
      });
      const revoked = await this.sessions.revokeAllForUser(tx, userId, now);
      // Links de redefinição ainda abertos deixam de valer.
      await tx.userToken.updateMany({
        where: { userId, purpose: 'PASSWORD_RESET', usedAt: null },
        data: { usedAt: now },
      });
      await this.outbox.enqueuePlatformEmail(tx, {
        template: 'password_changed',
        recipient: user.email,
        data: { firstName: firstName(user.fullName) },
      });
      await this.audit.record(tx, {
        action: 'auth.password_reset',
        actorType: 'USER',
        actorId: userId,
        entityType: 'user',
        entityId: userId,
        metadata: { sessionsRevoked: revoked },
        ip: meta.ip,
        requestId: meta.requestId,
      });
      return user.email;
    });
    await this.throttle.resetAccount(email);
  }

  /** Novo token de uso único; tokens anteriores do mesmo propósito deixam de valer. */
  private async issueToken(
    tx: Prisma.TransactionClient,
    userId: string,
    purpose: UserTokenPurpose,
    ttlMs: number,
  ): Promise<string> {
    const now = new Date();
    await tx.userToken.updateMany({ where: { userId, purpose, usedAt: null }, data: { usedAt: now } });
    const token = randomToken(32);
    await tx.userToken.create({
      data: {
        id: uuidv7(),
        userId,
        purpose,
        tokenHash: hashToken(token),
        createdAt: now,
        expiresAt: new Date(now.getTime() + ttlMs),
      },
    });
    return token;
  }

  /** Marca o token como usado de forma atômica (duas requisições simultâneas não usam o mesmo token). */
  private async consumeToken(
    tx: Prisma.TransactionClient,
    token: string,
    purpose: UserTokenPurpose,
  ): Promise<string> {
    const now = new Date();
    const tokenHash = hashToken(token);
    const { count } = await tx.userToken.updateMany({
      where: { tokenHash, purpose, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (count !== 1) throw new ApiError('TOKEN_INVALID');
    const row = await tx.userToken.findUniqueOrThrow({ where: { tokenHash }, select: { userId: true } });
    return row.userId;
  }
}
