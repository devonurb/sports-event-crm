import { Inject, Injectable } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { ENV, type Env } from '../../config/env';
import {
  RATE_LIMIT_STORE,
  RateLimitedError,
  storeOp,
  type RateLimitStore,
} from '../../common/security/rate-limit';

/** API §2.8: login de equipe, 5 falhas por 15 min por e-mail + IP. */
export const LOGIN_FAILURES_PER_PAIR = 5;
const PAIR_WINDOW_S = 15 * 60;
/** Bloqueio progressivo por conta (qualquer IP): a cada 10 falhas em 1 h, bloqueio crescente até 1 h. */
const ACCOUNT_WINDOW_S = 60 * 60;
const ACCOUNT_STEP = 10;

/**
 * Proteção contra força bruta no login. Chaves usam HMAC do e-mail (o Redis nunca vê o e-mail em claro).
 * Conta apenas falhas: a 6ª tentativa errada em 15 min é recusada antes de conferir a senha.
 */
@Injectable()
export class LoginThrottle {
  constructor(
    @Inject(RATE_LIMIT_STORE) private readonly store: RateLimitStore,
    @Inject(ENV) private readonly env: Env,
  ) {}

  private keys(email: string, ip: string) {
    const id = createHmac('sha256', this.env.CSRF_SECRET).update(`login:${email}`).digest('base64url');
    return { pair: `login:pair:${id}:${ip}`, account: `login:acct:${id}`, lock: `login:lock:${id}` };
  }

  async assertAllowed(email: string, ip: string): Promise<void> {
    const { pair, lock } = this.keys(email, ip);
    const [pairState, lockState] = await storeOp(() =>
      Promise.all([this.store.peek(pair), this.store.peek(lock)]),
    );
    if (lockState.count > 0) throw new RateLimitedError(Math.max(lockState.resetSeconds, 1));
    if (pairState.count >= LOGIN_FAILURES_PER_PAIR)
      throw new RateLimitedError(Math.max(pairState.resetSeconds, 1));
  }

  async recordFailure(email: string, ip: string): Promise<void> {
    const { pair, account, lock } = this.keys(email, ip);
    await storeOp(async () => {
      await this.store.hit(pair, PAIR_WINDOW_S);
      const { count } = await this.store.hit(account, ACCOUNT_WINDOW_S);
      if (count % ACCOUNT_STEP === 0) {
        const level = count / ACCOUNT_STEP;
        await this.store.setFlag(lock, Math.min(60 * 4 ** (level - 1), 3600));
      }
    });
  }

  async recordSuccess(email: string, ip: string): Promise<void> {
    const { pair, account } = this.keys(email, ip);
    await storeOp(() => this.store.clear(pair, account));
  }

  /** Após redefinir a senha por e-mail, a pessoa provou a posse da conta: os bloqueios caem. */
  async resetAccount(email: string): Promise<void> {
    const { account, lock } = this.keys(email, '');
    await storeOp(() => this.store.clear(account, lock));
  }
}
