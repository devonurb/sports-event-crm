import { describe, expect, it } from 'vitest';
import { MemoryRateLimitStore, RateLimitedError } from '../../common/security/rate-limit';
import type { Env } from '../../config/env';
import { DisabledBreachChecker, HibpBreachChecker } from './breach-checker';
import { CsrfService } from './csrf.service';
import { LoginThrottle } from './login-throttle';
import { PasswordService } from './password.service';
import { createHash, randomBytes } from 'node:crypto';

const env = { CSRF_SECRET: randomBytes(32).toString('base64') } as Env;

describe('LoginThrottle', () => {
  it('a 6ª tentativa errada em 15 min é bloqueada, mesmo com IP + e-mail', async () => {
    let now = 0;
    const throttle = new LoginThrottle(new MemoryRateLimitStore(() => now), env);
    for (let i = 0; i < 5; i++) {
      await throttle.assertAllowed('ana@example.com', '1.1.1.1');
      await throttle.recordFailure('ana@example.com', '1.1.1.1');
    }
    await expect(throttle.assertAllowed('ana@example.com', '1.1.1.1')).rejects.toBeInstanceOf(
      RateLimitedError,
    );
    // Outro IP ainda tenta (o bloqueio por conta só vem com 10 falhas).
    await expect(throttle.assertAllowed('ana@example.com', '2.2.2.2')).resolves.toBeUndefined();
    now += 15 * 60 * 1000 + 1;
    await expect(throttle.assertAllowed('ana@example.com', '1.1.1.1')).resolves.toBeUndefined();
  });

  it('bloqueio progressivo por conta a cada 10 falhas, de qualquer IP', async () => {
    let now = 0;
    const throttle = new LoginThrottle(new MemoryRateLimitStore(() => now), env);
    for (let i = 0; i < 10; i++) await throttle.recordFailure('bia@example.com', `10.0.0.${i}`);
    const err = await throttle.assertAllowed('bia@example.com', '9.9.9.9').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(RateLimitedError);
    expect((err as RateLimitedError).retryAfterSeconds).toBe(60);
    now += 61_000;
    await expect(throttle.assertAllowed('bia@example.com', '9.9.9.9')).resolves.toBeUndefined();
    for (let i = 0; i < 10; i++) await throttle.recordFailure('bia@example.com', `10.0.1.${i}`);
    const second = (await throttle
      .assertAllowed('bia@example.com', '9.9.9.9')
      .catch((e: unknown) => e)) as RateLimitedError;
    expect(second.retryAfterSeconds).toBe(240);
    await throttle.resetAccount('bia@example.com');
    await expect(throttle.assertAllowed('bia@example.com', '9.9.9.9')).resolves.toBeUndefined();
  });

  it('sucesso zera o contador do par', async () => {
    const throttle = new LoginThrottle(new MemoryRateLimitStore(), env);
    for (let i = 0; i < 4; i++) await throttle.recordFailure('c@example.com', '1.1.1.1');
    await throttle.recordSuccess('c@example.com', '1.1.1.1');
    for (let i = 0; i < 4; i++) await throttle.recordFailure('c@example.com', '1.1.1.1');
    await expect(throttle.assertAllowed('c@example.com', '1.1.1.1')).resolves.toBeUndefined();
  });
});

describe('CsrfService', () => {
  const csrf = new CsrfService(env);
  const session = '0193f2a0-0000-7000-8000-000000000001';

  it('vale só para a sessão a que foi amarrado', () => {
    const token = csrf.issue(session);
    expect(csrf.verify(session, token, token)).toBe(true);
    expect(csrf.verify(null, token, token)).toBe(false);
    expect(csrf.verify('0193f2a0-0000-7000-8000-000000000002', token, token)).toBe(false);
    const anon = csrf.issue(null);
    expect(csrf.verify(null, anon, anon)).toBe(true);
    expect(csrf.verify(session, anon, anon)).toBe(false);
  });

  it('cabeçalho tem que ser igual ao cookie', () => {
    const token = csrf.issue(null);
    expect(csrf.verify(null, token, undefined)).toBe(false);
    expect(csrf.verify(null, token, csrf.issue(null))).toBe(false);
    expect(csrf.verify(null, 'a.b', 'a.b')).toBe(false);
  });
});

describe('PasswordService', () => {
  const passwords = new PasswordService(new DisabledBreachChecker());

  it('Argon2id com os parâmetros da política; normaliza Unicode', async () => {
    const hash = await passwords.hash('senha comprida ção');
    expect(hash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(passwords.needsRehash(hash)).toBe(false);
    // "ç" composto (U+00E7) e decomposto (c + U+0327) são a mesma senha.
    expect(await passwords.verify(hash, 'senha comprida ção')).toBe(true);
    expect(await passwords.verify(hash, 'outra senha qualquer')).toBe(false);
    expect(await passwords.verify(null, 'qualquer')).toBe(false);
    expect(passwords.needsRehash('$argon2id$v=19$m=4096,t=3,p=1$abc$def')).toBe(true);
  });

  it('senha vazada → VALIDATION_FAILED com código no campo', async () => {
    const leaky = new PasswordService({ isBreached: async () => true });
    await expect(leaky.assertNotBreached('password1234', 'password')).rejects.toMatchObject({
      code: 'VALIDATION_FAILED',
      errors: [{ path: 'password', code: 'PASSWORD_BREACHED' }],
    });
  });
});

describe('HibpBreachChecker', () => {
  it('envia só o prefixo de 5 caracteres do SHA-1 e confere o sufixo', async () => {
    const sha1 = createHash('sha1').update('password').digest('hex').toUpperCase();
    const urls: string[] = [];
    const checker = new HibpBreachChecker(async (url) => {
      urls.push(String(url));
      return new Response(`0000000000000000000000000000000000A:0\r\n${sha1.slice(5)}:3730471\r\n`);
    });
    expect(await checker.isBreached('password')).toBe(true);
    expect(urls[0]).toBe(`https://api.pwnedpasswords.com/range/${sha1.slice(0, 5)}`);
    expect(urls[0]).not.toContain(sha1.slice(5));
  });

  it('sufixo com contagem 0 (preenchimento) não conta; falha do serviço não bloqueia', async () => {
    const sha1 = createHash('sha1').update('x').digest('hex').toUpperCase();
    expect(await new HibpBreachChecker(async () => new Response(`${sha1.slice(5)}:0`)).isBreached('x')).toBe(
      false,
    );
    expect(
      await new HibpBreachChecker(async () => {
        throw new Error('rede');
      }).isBreached('x'),
    ).toBe(false);
  });
});
