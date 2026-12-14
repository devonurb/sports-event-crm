import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  accountResponseSchema,
  envelopeSchema,
  mfaEnableRequestSchema,
  mfaSetupResponseSchema,
  okResponseSchema,
  recoveryCodesResponseSchema,
  sessionListResponseSchema,
  type AccountResponse,
  type SessionSummary,
} from '@crm/validation';
import { createZodDto } from 'nestjs-zod';
import { AuditService } from '../../common/audit/audit.service';
import { Authenticated, StepUp } from '../../common/access/access.decorators';
import { ApiError } from '../../common/errors/api-error';
import { TenantDb } from '../../database/tenant-db';
import { MfaService } from './mfa.service';
import { requestMeta, type RequestWithAuth } from './request-context';
import { SESSION_MAX_MS } from './session.service';

class MfaEnableDto extends createZodDto(mfaEnableRequestSchema) {}
class AccountEnvelope extends createZodDto(envelopeSchema(accountResponseSchema)) {}
class SessionsEnvelope extends createZodDto(envelopeSchema(sessionListResponseSchema)) {}
class MfaSetupEnvelope extends createZodDto(envelopeSchema(mfaSetupResponseSchema)) {}
class RecoveryCodesEnvelope extends createZodDto(envelopeSchema(recoveryCodesResponseSchema)) {}
class OkEnvelope extends createZodDto(envelopeSchema(okResponseSchema)) {}

/** Conta da pessoa logada: perfil, MFA e sessões (API §3.1). */
@ApiTags('Conta')
@Controller('account')
export class AccountController {
  constructor(
    private readonly db: TenantDb,
    private readonly mfa: MfaService,
    private readonly audit: AuditService,
  ) {}

  /** Aceita sessão parcial para a interface saber que falta o MFA (`mfaPending`), sem expor organizações. */
  @Authenticated({ allowPartial: true })
  @Get()
  @ApiOkResponse({ type: AccountEnvelope })
  async get(@Req() req: RequestWithAuth): Promise<AccountResponse> {
    const auth = req.auth!;
    return this.db.run({ organizationId: null, userId: auth.userId }, async (tx) => {
      const user = await tx.user.findUniqueOrThrow({ where: { id: auth.userId } });
      // RLS: own_memberships + member_organizations mostram só as organizações desta pessoa.
      const memberships = auth.partial
        ? []
        : await tx.membership.findMany({
            where: { userId: auth.userId, status: 'ACTIVE' },
            select: {
              organization: { select: { codePrefix: true, tradeName: true } },
              role: { select: { key: true } },
            },
          });
      return {
        id: user.id,
        email: user.email,
        fullName: user.fullName,
        emailVerified: user.emailVerifiedAt !== null,
        mfaEnabled: user.mfaEnabledAt !== null,
        mfaPending: auth.partial,
        // O slug público da organização chega com o módulo de organizações (S2); até lá, o prefixo de código.
        organizations: memberships.map((m) => ({
          slug: m.organization.codePrefix.toLowerCase(),
          name: m.organization.tradeName,
          role: m.role.key,
        })),
      };
    });
  }

  @Authenticated()
  @Post('mfa/setup')
  @HttpCode(200)
  @ApiOkResponse({ type: MfaSetupEnvelope })
  setupMfa(@Req() req: RequestWithAuth) {
    return this.mfa.setup(req.auth!);
  }

  /** Devolve os códigos de recuperação uma única vez. */
  @Authenticated()
  @Post('mfa/enable')
  @HttpCode(200)
  @ApiOkResponse({ type: RecoveryCodesEnvelope })
  async enableMfa(@Body() body: MfaEnableDto, @Req() req: RequestWithAuth) {
    return { recoveryCodes: await this.mfa.enable(req.auth!, body.code, requestMeta(req)) };
  }

  @StepUp()
  @Post('mfa/recovery-codes')
  @HttpCode(200)
  @ApiOkResponse({ type: RecoveryCodesEnvelope })
  async regenerateRecoveryCodes(@Req() req: RequestWithAuth) {
    return { recoveryCodes: await this.mfa.regenerateRecoveryCodes(req.auth!, requestMeta(req)) };
  }

  @StepUp()
  @Delete('mfa')
  @ApiOkResponse({ type: OkEnvelope })
  async disableMfa(@Req() req: RequestWithAuth) {
    await this.mfa.disable(req.auth!, requestMeta(req));
    return { ok: true } as const;
  }

  @Authenticated()
  @Get('sessions')
  @ApiOkResponse({ type: SessionsEnvelope })
  async listSessions(@Req() req: RequestWithAuth): Promise<SessionSummary[]> {
    const auth = req.auth!;
    const now = new Date();
    const rows = await this.db.run({ organizationId: null, userId: auth.userId }, (tx) =>
      tx.session.findMany({
        where: {
          userId: auth.userId,
          revokedAt: null,
          expiresAt: { gt: now },
          createdAt: { gt: new Date(now.getTime() - SESSION_MAX_MS) },
        },
        orderBy: { lastSeenAt: 'desc' },
        take: 50,
      }),
    );
    return rows.map((s) => ({
      id: s.id,
      current: s.id === auth.sessionId,
      createdAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt.toISOString(),
      ip: s.ip,
      userAgent: s.userAgent,
    }));
  }

  /** Revoga uma sessão da própria pessoa. Sessão de outra pessoa responde 404, como se não existisse. */
  @Authenticated()
  @Delete('sessions/:id')
  @ApiOkResponse({ type: OkEnvelope })
  async revokeSession(
    @Param('id', new ParseUUIDPipe({ version: '7' })) id: string,
    @Req() req: RequestWithAuth,
  ) {
    const auth = req.auth!;
    const meta = requestMeta(req);
    await this.db.run({ organizationId: null, userId: auth.userId }, async (tx) => {
      const { count } = await tx.session.updateMany({
        where: { id, userId: auth.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (count === 0) throw new ApiError('NOT_FOUND');
      await this.audit.record(tx, {
        action: 'auth.session_revoked',
        actorType: 'USER',
        actorId: auth.userId,
        entityType: 'session',
        entityId: id,
        ip: meta.ip,
        requestId: meta.requestId,
      });
    });
    return { ok: true } as const;
  }
}
