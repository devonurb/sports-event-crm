import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import { ApiAcceptedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import {
  acceptedResponseSchema,
  csrfResponseSchema,
  emailRequestSchema,
  envelopeSchema,
  loginRequestSchema,
  loginResponseSchema,
  mfaVerifyRequestSchema,
  okResponseSchema,
  resetPasswordRequestSchema,
  signupRequestSchema,
  tokenRequestSchema,
} from '@crm/validation';
import type { Response } from 'express';
import { createZodDto } from 'nestjs-zod';
import { Authenticated, Public } from '../../common/access/access.decorators';
import { AuthService } from './auth.service';
import { clearSessionCookie, setCsrfCookie, setSessionCookie } from './cookies';
import { CsrfService } from './csrf.service';
import { MfaService } from './mfa.service';
import { requestMeta, type RequestWithAuth } from './request-context';

class SignupDto extends createZodDto(signupRequestSchema) {}
class LoginDto extends createZodDto(loginRequestSchema) {}
class EmailDto extends createZodDto(emailRequestSchema) {}
class TokenDto extends createZodDto(tokenRequestSchema) {}
class ResetPasswordDto extends createZodDto(resetPasswordRequestSchema) {}
class MfaVerifyDto extends createZodDto(mfaVerifyRequestSchema) {}
class AcceptedEnvelope extends createZodDto(envelopeSchema(acceptedResponseSchema)) {}
class LoginEnvelope extends createZodDto(envelopeSchema(loginResponseSchema)) {}
class CsrfEnvelope extends createZodDto(envelopeSchema(csrfResponseSchema)) {}
class OkEnvelope extends createZodDto(envelopeSchema(okResponseSchema)) {}

const ACCEPTED = { status: 'accepted' } as const;
const OK = { ok: true } as const;

/** Identidade da equipe (API §3.1). */
@ApiTags('Autenticação')
@Controller('auth')
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly mfa: MfaService,
    private readonly csrf: CsrfService,
  ) {}

  /** Emite (ou renova) o token CSRF da sessão atual ou anônima. Chamado ao abrir o app e após `CSRF_FAILED`. */
  @Public()
  @Get('csrf')
  @ApiOkResponse({ type: CsrfEnvelope })
  issueCsrf(@Req() req: RequestWithAuth, @Res({ passthrough: true }) res: Response) {
    const csrfToken = this.csrf.issue(req.auth?.sessionId ?? null);
    setCsrfCookie(res, csrfToken);
    return { csrfToken };
  }

  /** Sempre 202: não revela se o e-mail já tem conta (quem já tem recebe um aviso por e-mail). */
  @Public()
  @Post('signup')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: AcceptedEnvelope })
  async signup(@Body() body: SignupDto, @Req() req: RequestWithAuth) {
    await this.auth.signup(body, requestMeta(req));
    return ACCEPTED;
  }

  @Public()
  @Post('verify-email')
  @HttpCode(200)
  @ApiOkResponse({ type: OkEnvelope })
  async verifyEmail(@Body() body: TokenDto, @Req() req: RequestWithAuth) {
    await this.auth.verifyEmail(body.token, requestMeta(req));
    return OK;
  }

  @Public()
  @Post('verify-email/resend')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: AcceptedEnvelope })
  async resendVerification(@Body() body: EmailDto, @Req() req: RequestWithAuth) {
    await this.auth.resendVerification(body.email, requestMeta(req));
    return ACCEPTED;
  }

  /** Cria sessão nova (a anterior, se houver, é encerrada: sem fixação de sessão). Com MFA, a sessão é parcial. */
  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOkResponse({ type: LoginEnvelope })
  async login(
    @Body() body: LoginDto,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
  ) {
    const meta = requestMeta(req);
    const result = await this.auth.login(body, meta);
    if (req.auth) await this.auth.logout(req.auth.sessionId, req.auth.userId, meta);
    setSessionCookie(res, result.sessionToken);
    setCsrfCookie(res, this.csrf.issue(result.sessionId));
    return { mfaRequired: result.mfaRequired };
  }

  /** Segundo fator do login e também o step-up de ações sensíveis. */
  @Authenticated({ allowPartial: true })
  @Post('mfa/verify')
  @HttpCode(200)
  @ApiOkResponse({ type: OkEnvelope })
  async verifyMfa(@Body() body: MfaVerifyDto, @Req() req: RequestWithAuth) {
    await this.mfa.verify(req.auth!, body, requestMeta(req));
    return OK;
  }

  @Authenticated({ allowPartial: true })
  @Post('logout')
  @HttpCode(200)
  @ApiOkResponse({ type: OkEnvelope })
  async logout(@Req() req: RequestWithAuth, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(req.auth!.sessionId, req.auth!.userId, requestMeta(req));
    clearSessionCookie(res);
    setCsrfCookie(res, this.csrf.issue(null));
    return OK;
  }

  /** Sempre 202, exista ou não a conta. */
  @Public()
  @Post('password/forgot')
  @HttpCode(202)
  @ApiAcceptedResponse({ type: AcceptedEnvelope })
  async forgotPassword(@Body() body: EmailDto, @Req() req: RequestWithAuth) {
    await this.auth.forgotPassword(body.email, requestMeta(req));
    return ACCEPTED;
  }

  /** Troca a senha e encerra todas as sessões; a pessoa entra de novo com a senha nova. */
  @Public()
  @Post('password/reset')
  @HttpCode(200)
  @ApiOkResponse({ type: OkEnvelope })
  async resetPassword(
    @Body() body: ResetPasswordDto,
    @Req() req: RequestWithAuth,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.resetPassword(body, requestMeta(req));
    clearSessionCookie(res);
    setCsrfCookie(res, this.csrf.issue(null));
    return OK;
  }
}
