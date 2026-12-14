import type { CookieOptions, Response } from 'express';
import { CSRF_COOKIE } from './csrf.service';
import { SESSION_COOKIE, SESSION_MAX_MS } from './session.service';

/** Prefixo `__Host-`: exige Secure, Path=/ e proíbe Domain, então subdomínios não conseguem sobrescrever. */
const base: CookieOptions = { secure: true, sameSite: 'lax', path: '/' };

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE, token, { ...base, httpOnly: true, maxAge: SESSION_MAX_MS });
}

/** Legível pelo JavaScript de propósito: o cliente copia o valor para o cabeçalho `X-CSRF-Token`. */
export function setCsrfCookie(res: Response, token: string): void {
  res.cookie(CSRF_COOKIE, token, { ...base, httpOnly: false, maxAge: SESSION_MAX_MS });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE, { ...base, httpOnly: true });
}
