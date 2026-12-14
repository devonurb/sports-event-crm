import { Global, Module } from '@nestjs/common';
import { ENV, type Env } from '../../config/env';
import { AccountController } from './account.controller';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { BREACH_CHECKER, DisabledBreachChecker, HibpBreachChecker } from './breach-checker';
import { CsrfService } from './csrf.service';
import { LoginThrottle } from './login-throttle';
import { MfaService } from './mfa.service';
import { PasswordService } from './password.service';
import { SessionService } from './session.service';

/** Identidade e sessão da equipe (S1). Global porque o guard de acesso usa sessão e CSRF em toda rota. */
@Global()
@Module({
  controllers: [AuthController, AccountController],
  providers: [
    {
      provide: BREACH_CHECKER,
      inject: [ENV],
      useFactory: (env: Env) =>
        env.PASSWORD_BREACH_CHECK === 'hibp' ? new HibpBreachChecker() : new DisabledBreachChecker(),
    },
    PasswordService,
    SessionService,
    CsrfService,
    LoginThrottle,
    AuthService,
    MfaService,
  ],
  exports: [SessionService, CsrfService],
})
export class IdentityModule {}
