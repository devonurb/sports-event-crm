import { Inject, Injectable } from '@nestjs/common';
import { hmacSha256, randomToken, safeEqual } from '@crm/crypto';
import { ENV, type Env } from '../../config/env';

export const CSRF_COOKIE = '__Host-csrf';
export const CSRF_HEADER = 'x-csrf-token';

/**
 * CSRF double-submit amarrado à sessão por HMAC (API §3.1): `nonce.HMAC(segredo, vínculo.nonce)`.
 * O vínculo é o id da sessão ou `anon` antes do login. Um token roubado de outra sessão não vale nesta,
 * e um token anterior ao login deixa de valer depois dele (a resposta do login traz um novo).
 */
@Injectable()
export class CsrfService {
  constructor(@Inject(ENV) private readonly env: Env) {}

  issue(sessionId: string | null): string {
    const nonce = randomToken(16);
    return `${nonce}.${this.sign(sessionId, nonce)}`;
  }

  verify(
    sessionId: string | null,
    cookieToken: string | undefined,
    headerToken: string | undefined,
  ): boolean {
    if (!cookieToken || !headerToken || cookieToken.length > 200) return false;
    if (!safeEqual(cookieToken, headerToken)) return false;
    const [nonce, mac, ...rest] = cookieToken.split('.');
    if (!nonce || !mac || rest.length > 0) return false;
    return safeEqual(mac, this.sign(sessionId, nonce));
  }

  private sign(sessionId: string | null, nonce: string): string {
    return hmacSha256(this.env.CSRF_SECRET, `${sessionId ?? 'anon'}.${nonce}`);
  }
}
