import { Inject, Injectable } from '@nestjs/common';
import {
  base32Encode,
  generateTotpSecret,
  hashToken,
  open,
  otpauthUri,
  seal,
  verifyTotp,
  type Keyring,
} from '@crm/crypto';
import type { MfaVerifyRequest } from '@crm/validation';
import type { Prisma } from '@prisma/client';
import { randomInt } from 'node:crypto';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { KEYRING } from '../../common/security/security.module';
import {
  RATE_LIMIT_STORE,
  RateLimitedError,
  storeOp,
  type RateLimitStore,
} from '../../common/security/rate-limit';
import { TenantDb } from '../../database/tenant-db';
import type { RequestMeta } from './request-context';
import { SessionService, type AuthContext } from './session.service';

const ISSUER = 'Sports Event CRM';
const RECOVERY_CODES = 10;
/** Alfabeto sem caracteres ambíguos (0/O, 1/I/L). 12 símbolos ≈ 60 bits por código. */
const RECOVERY_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
/** 5 códigos errados por 15 min por usuário; a 6ª tentativa é recusada antes de conferir (como o login). */
const MFA_ATTEMPTS = 5;
const MFA_WINDOW_S = 15 * 60;

const secretAad = (userId: string) => `users.mfa_secret:${userId}`;
/** Normaliza para comparar: maiúsculas, sem hífens nem espaços. */
const normalizeRecovery = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, '');

function newRecoveryCode(): string {
  let raw = '';
  for (let i = 0; i < 12; i++) raw += RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)];
  return `${raw.slice(0, 4)}-${raw.slice(4, 8)}-${raw.slice(8)}`;
}

/** MFA TOTP: configuração, ativação, verificação/step-up e códigos de recuperação (RBAC §6). */
@Injectable()
export class MfaService {
  constructor(
    private readonly db: TenantDb,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
    @Inject(KEYRING) private readonly keyring: Keyring,
    @Inject(RATE_LIMIT_STORE) private readonly limits: RateLimitStore,
  ) {}

  /** Gera um segredo pendente (ainda não ativo) e devolve para o aplicativo autenticador. */
  async setup(auth: AuthContext): Promise<{ secret: string; otpauthUri: string }> {
    if (auth.mfaEnabled)
      throw new ApiError('INVALID_STATE_TRANSITION', 'A verificação em duas etapas já está ativa.');
    const secret = generateTotpSecret();
    await this.db.run({ organizationId: null, userId: auth.userId }, (tx) =>
      tx.user.update({
        where: { id: auth.userId },
        data: {
          mfaSecretEnc: new Uint8Array(seal(this.keyring, secret, secretAad(auth.userId))),
          mfaLastUsedStep: null,
        },
      }),
    );
    return { secret: base32Encode(secret), otpauthUri: otpauthUri(secret, auth.email, ISSUER) };
  }

  /** Ativa com um código do segredo pendente; devolve os códigos de recuperação uma única vez. */
  async enable(auth: AuthContext, code: string, meta: RequestMeta): Promise<string[]> {
    if (auth.mfaEnabled)
      throw new ApiError('INVALID_STATE_TRANSITION', 'A verificação em duas etapas já está ativa.');
    await this.assertAttemptsLeft(auth.userId);
    return this.db.run({ organizationId: null, userId: auth.userId }, async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: auth.userId } });
      if (!user.mfaSecretEnc)
        throw new ApiError('INVALID_STATE_TRANSITION', 'Configure a verificação antes de ativar.');
      const step = verifyTotp(
        this.secretOf(user.id, user.mfaSecretEnc),
        code,
        Date.now(),
        user.mfaLastUsedStep,
      );
      if (step === null) {
        await this.countFailure(auth.userId);
        throw new ApiError('MFA_CODE_INVALID');
      }
      const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
      const now = new Date();
      await tx.user.update({
        where: { id: user.id },
        data: {
          mfaEnabledAt: now,
          mfaLastUsedStep: step,
          mfaRecoveryCodes: codes.map((c) => hashToken(normalizeRecovery(c))),
        },
      });
      await this.sessions.markMfaVerified(tx, auth.sessionId, now);
      await this.audit.record(tx, {
        action: 'auth.mfa_enabled',
        actorType: 'USER',
        actorId: user.id,
        entityType: 'user',
        entityId: user.id,
        ip: meta.ip,
        requestId: meta.requestId,
      });
      return codes;
    });
  }

  /** Segundo fator do login e step-up. Código TOTP (sem reutilização) ou código de recuperação (uso único). */
  async verify(auth: AuthContext, input: MfaVerifyRequest, meta: RequestMeta): Promise<void> {
    if (!auth.mfaEnabled) throw new ApiError('MFA_REQUIRED');
    await this.assertAttemptsLeft(auth.userId);

    const ok = await this.db.run({ organizationId: null, userId: auth.userId }, async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: auth.userId } });
      let method: 'totp' | 'recovery_code';
      if (input.code !== undefined) {
        method = 'totp';
        const step = user.mfaSecretEnc
          ? verifyTotp(
              this.secretOf(user.id, user.mfaSecretEnc),
              input.code,
              Date.now(),
              user.mfaLastUsedStep,
            )
          : null;
        // Atualização condicional: duas requisições com o mesmo código não passam as duas.
        const accepted =
          step !== null &&
          (
            await tx.user.updateMany({
              where: {
                id: user.id,
                OR: [{ mfaLastUsedStep: null }, { mfaLastUsedStep: { lt: step } }],
              },
              data: { mfaLastUsedStep: step },
            })
          ).count === 1;
        if (!accepted) return this.failed(tx, auth, meta, method);
      } else {
        method = 'recovery_code';
        const hash = hashToken(normalizeRecovery(input.recoveryCode ?? ''));
        const remaining = user.mfaRecoveryCodes.filter((h) => h !== hash);
        const accepted =
          remaining.length < user.mfaRecoveryCodes.length &&
          (
            await tx.user.updateMany({
              where: { id: user.id, mfaRecoveryCodes: { has: hash } },
              data: { mfaRecoveryCodes: remaining },
            })
          ).count === 1;
        if (!accepted) return this.failed(tx, auth, meta, method);
      }
      await this.sessions.markMfaVerified(tx, auth.sessionId);
      await this.audit.record(tx, {
        action: 'auth.mfa_verified',
        actorType: 'USER',
        actorId: auth.userId,
        entityType: 'session',
        entityId: auth.sessionId,
        metadata: { method, stepUp: !auth.partial },
        ip: meta.ip,
        requestId: meta.requestId,
      });
      return true;
    });
    if (!ok) {
      await this.countFailure(auth.userId);
      throw new ApiError('MFA_CODE_INVALID');
    }
  }

  private async assertAttemptsLeft(userId: string): Promise<void> {
    const state = await storeOp(() => this.limits.peek(`mfa:fail:${userId}`));
    if (state.count >= MFA_ATTEMPTS) throw new RateLimitedError(Math.max(state.resetSeconds, 1));
  }

  private async countFailure(userId: string): Promise<void> {
    await storeOp(() => this.limits.hit(`mfa:fail:${userId}`, MFA_WINDOW_S));
  }

  async regenerateRecoveryCodes(auth: AuthContext, meta: RequestMeta): Promise<string[]> {
    const codes = Array.from({ length: RECOVERY_CODES }, newRecoveryCode);
    await this.db.run({ organizationId: null, userId: auth.userId }, async (tx) => {
      await tx.user.update({
        where: { id: auth.userId },
        data: { mfaRecoveryCodes: codes.map((c) => hashToken(normalizeRecovery(c))) },
      });
      await this.audit.record(tx, {
        action: 'auth.mfa_recovery_codes_regenerated',
        actorType: 'USER',
        actorId: auth.userId,
        entityType: 'user',
        entityId: auth.userId,
        ip: meta.ip,
        requestId: meta.requestId,
      });
    });
    return codes;
  }

  async disable(auth: AuthContext, meta: RequestMeta): Promise<void> {
    await this.db.run({ organizationId: null, userId: auth.userId }, async (tx) => {
      await tx.user.update({
        where: { id: auth.userId },
        data: { mfaEnabledAt: null, mfaSecretEnc: null, mfaRecoveryCodes: [], mfaLastUsedStep: null },
      });
      await this.audit.record(tx, {
        action: 'auth.mfa_disabled',
        actorType: 'USER',
        actorId: auth.userId,
        entityType: 'user',
        entityId: auth.userId,
        ip: meta.ip,
        requestId: meta.requestId,
      });
    });
  }

  private secretOf(userId: string, sealed: Uint8Array): Buffer {
    return open(this.keyring, sealed, secretAad(userId));
  }

  /** Falha registrada na própria transação (que confirma, para a auditoria ficar), depois responde 401. */
  private async failed(
    tx: Prisma.TransactionClient,
    auth: AuthContext,
    meta: RequestMeta,
    method: string,
  ): Promise<false> {
    await this.audit.record(tx, {
      action: 'auth.mfa_failed',
      actorType: 'USER',
      actorId: auth.userId,
      entityType: 'session',
      entityId: auth.sessionId,
      metadata: { method },
      ip: meta.ip,
      requestId: meta.requestId,
    });
    return false;
  }
}
