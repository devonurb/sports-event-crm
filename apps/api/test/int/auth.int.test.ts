import { open, parseKeyring, hotp, totpStep, base32Decode } from '@crm/crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { PrismaClient } from '@prisma/client';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Controller, Post } from '@nestjs/common';
import { StepUp } from '../../src/common/access/access.decorators';
import { Browser } from '../support/browser';
import { createTestApp } from '../support/create-test-app';
import { applyTestEnv } from '../support/test-env';

@Controller('_test')
class SensitiveController {
  /** Ação marcada MFA (RBAC §6), para o critério de aceite do S1. */
  @StepUp()
  @Post('sensitive')
  sensitive() {
    return { done: true };
  }
}

const PASSWORD = 'uma senha longa o bastante';

describe('Identidade e sessão (S1)', () => {
  let app: NestExpressApplication;
  let admin: PrismaClient; // papel crm_worker: lê a outbox (política outbox_dispatch)
  let redis: Redis;
  let n = 0;
  const email = () => `pessoa${Date.now()}${n++}@example.com`;

  beforeAll(async () => {
    applyTestEnv();
    app = await createTestApp({ controllers: [SensitiveController] });
    admin = new PrismaClient({ datasourceUrl: process.env.WORKER_DATABASE_URL });
    redis = new Redis(process.env.REDIS_URL!);
  });

  afterAll(async () => {
    await app.close();
    await admin.$disconnect();
    redis.disconnect();
  });

  beforeEach(async () => {
    const keys = await redis.keys('crm:rl:*');
    if (keys.length) await redis.del(...keys);
  });

  /** Lê o token selado do último e-mail para o destinatário (o que o worker faria). */
  async function lastEmail(recipient: string, template: string) {
    const row = await admin.notification.findFirst({
      where: { recipient, template },
      orderBy: { createdAt: 'desc' },
    });
    if (!row) return null;
    const payload = row.payload as { sealed?: string };
    const secrets = payload.sealed
      ? (JSON.parse(
          open(
            parseKeyring(process.env.ENCRYPTION_KEYS!),
            Buffer.from(payload.sealed, 'base64'),
            `notifications.payload:${row.id}`,
          ).toString(),
        ) as { token: string })
      : null;
    return { row, token: secrets?.token };
  }

  async function verifiedUser(): Promise<{ email: string; browser: Browser }> {
    const address = email();
    const browser = await new Browser(app).primeCsrf();
    expect(
      (await browser.post('/auth/signup', { email: address, password: PASSWORD, fullName: 'Ana Souza' }))
        .status,
    ).toBe(202);
    const mail = await lastEmail(address, 'email_verification');
    expect((await browser.post('/auth/verify-email', { token: mail!.token })).status).toBe(200);
    return { email: address, browser };
  }

  async function login(browser: Browser, address: string, password = PASSWORD) {
    return browser.post('/auth/login', { email: address, password });
  }

  it('cadastro → e-mail na outbox (token cifrado) → verificação → login → conta', async () => {
    const address = email();
    const browser = await new Browser(app).primeCsrf();
    const res = await browser.post('/auth/signup', {
      email: address.toUpperCase(),
      password: PASSWORD,
      fullName: 'Ana Souza',
    });
    expect(res.status).toBe(202);

    const mail = await lastEmail(address, 'email_verification');
    expect(mail?.row.organizationId).toBeNull();
    expect(JSON.stringify(mail?.row.payload)).not.toContain(mail!.token!);

    expect((await login(browser, address)).body.code).toBe('EMAIL_NOT_VERIFIED');
    expect((await browser.post('/auth/verify-email', { token: mail!.token })).status).toBe(200);
    expect((await browser.post('/auth/verify-email', { token: mail!.token })).body.code).toBe(
      'TOKEN_INVALID',
    );

    const ok = await login(browser, address);
    expect(ok.status).toBe(200);
    expect(ok.body.data).toEqual({ mfaRequired: false });
    expect(browser.cookies.get('__Host-sid')).toBeTruthy();

    const account = await browser.get('/account');
    expect(account.body.data).toMatchObject({
      email: address,
      emailVerified: true,
      mfaEnabled: false,
      organizations: [],
    });
  });

  it('cadastro com e-mail existente responde igual e só avisa a dona da conta', async () => {
    const { email: address } = await verifiedUser();
    const other = await new Browser(app).primeCsrf();
    const res = await other.post('/auth/signup', {
      email: address,
      password: 'outra senha bem longa',
      fullName: 'Intrusa',
    });
    expect(res.status).toBe(202);
    expect(res.body.data).toEqual({ status: 'accepted' });
    expect(await lastEmail(address, 'account_exists')).not.toBeNull();
  });

  it('senha errada → 401 genérico; a 6ª tentativa errada em 15 min é bloqueada (429), mesmo com a senha certa', async () => {
    const { email: address } = await verifiedUser();
    const browser = await new Browser(app).primeCsrf();
    for (let i = 0; i < 5; i++) {
      const res = await login(browser, address, 'senha errada de propósito');
      expect(res.status).toBe(401);
      expect(res.body.code).toBe('INVALID_CREDENTIALS');
    }
    const blocked = await login(browser, address);
    expect(blocked.status).toBe(429);
    expect(blocked.body.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);

    // E-mail inexistente recebe a mesma resposta que senha errada.
    const unknown = await login(await new Browser(app).primeCsrf(), 'ninguem@example.com');
    expect(unknown.body.code).toBe('INVALID_CREDENTIALS');
  });

  it('logout encerra a sessão no servidor; o cookie antigo não vale mais', async () => {
    const { email: address, browser } = await verifiedUser();
    await login(browser, address);
    const stolen = browser.cookies.get('__Host-sid')!;
    expect((await browser.post('/auth/logout')).status).toBe(200);

    const replay = new Browser(app);
    replay.cookies.set('__Host-sid', stolen);
    expect((await replay.get('/account')).status).toBe(401);
  });

  it('login troca a sessão (sem fixação) e o token CSRF antigo deixa de valer', async () => {
    const { email: address, browser } = await verifiedUser();
    const anonCsrf = browser.cookies.get('__Host-csrf')!;
    await login(browser, address);
    const first = browser.cookies.get('__Host-sid');
    await login(browser, address);
    expect(browser.cookies.get('__Host-sid')).not.toBe(first);

    browser.cookies.set('__Host-csrf', anonCsrf);
    expect((await browser.post('/account/mfa/setup')).body.code).toBe('CSRF_FAILED');
  });

  it('esqueci a senha: sempre 202; redefinição troca a senha e encerra todas as sessões', async () => {
    const { email: address, browser } = await verifiedUser();
    await login(browser, address);
    const other = await new Browser(app).primeCsrf();
    await login(other, address);

    const anon = await new Browser(app).primeCsrf();
    expect((await anon.post('/auth/password/forgot', { email: 'ninguem@example.com' })).status).toBe(202);
    expect((await anon.post('/auth/password/forgot', { email: address })).status).toBe(202);
    const mail = await lastEmail(address, 'password_reset');

    const newPassword = 'nova senha também longa';
    expect((await anon.post('/auth/password/reset', { token: mail!.token, newPassword })).status).toBe(200);
    expect((await anon.post('/auth/password/reset', { token: mail!.token, newPassword })).body.code).toBe(
      'TOKEN_INVALID',
    );

    expect((await browser.get('/account')).status).toBe(401);
    expect((await other.get('/account')).status).toBe(401);
    expect((await login(await new Browser(app).primeCsrf(), address)).body.code).toBe('INVALID_CREDENTIALS');
    expect((await login(await new Browser(app).primeCsrf(), address, newPassword)).status).toBe(200);
    expect(await lastEmail(address, 'password_changed')).not.toBeNull();
  });

  it('MFA: ativação, login parcial, código, reutilização recusada, recuperação de uso único', async () => {
    const { email: address, browser } = await verifiedUser();
    await login(browser, address);

    const setup = await browser.post('/account/mfa/setup');
    expect(setup.status).toBe(200);
    const secret = base32Decode(setup.body.data.secret);
    expect(setup.body.data.otpauthUri).toMatch(/^otpauth:\/\/totp\//);

    const code = (offset = 0) => hotp(secret, totpStep(Date.now()) + offset);
    expect(
      (await browser.post('/account/mfa/enable', { code: '000000' === code() ? '111111' : '000000' })).body
        .code,
    ).toBe('MFA_CODE_INVALID');
    const enabled = await browser.post('/account/mfa/enable', { code: code() });
    expect(enabled.status).toBe(200);
    const recovery: string[] = enabled.body.data.recoveryCodes;
    expect(recovery).toHaveLength(10);

    // Novo login: sessão parcial, só verifica MFA, sai ou lê a conta (sem organizações).
    const fresh = await new Browser(app).primeCsrf();
    expect((await login(fresh, address)).body.data).toEqual({ mfaRequired: true });
    expect((await fresh.get('/account')).body.data.mfaPending).toBe(true);
    expect((await fresh.get('/account/sessions')).status).toBe(401);

    // O código usado na ativação não vale de novo.
    expect((await fresh.post('/auth/mfa/verify', { code: code() })).body.code).toBe('MFA_CODE_INVALID');
    expect((await fresh.post('/auth/mfa/verify', { code: code(1) })).status).toBe(200);
    expect((await fresh.get('/account/sessions')).status).toBe(200);

    // Código de recuperação: aceita com outra formatação, uma vez só.
    const third = await new Browser(app).primeCsrf();
    await login(third, address);
    const rc = recovery[0]!.toLowerCase().replace(/-/g, ' ');
    expect((await third.post('/auth/mfa/verify', { recoveryCode: rc })).status).toBe(200);
    const fourth = await new Browser(app).primeCsrf();
    await login(fourth, address);
    expect((await fourth.post('/auth/mfa/verify', { recoveryCode: rc })).body.code).toBe('MFA_CODE_INVALID');
  });

  it('ação marcada MFA: sem MFA → 403 MFA_REQUIRED; MFA antigo → 401 STEP_UP_REQUIRED; após verificar, passa', async () => {
    const { email: address, browser } = await verifiedUser();
    await login(browser, address);
    const noMfa = await browser.post('/_test/sensitive');
    expect(noMfa.status).toBe(403);
    expect(noMfa.body.code).toBe('MFA_REQUIRED');

    const setup = await browser.post('/account/mfa/setup');
    const secret = base32Decode(setup.body.data.secret);
    await browser.post('/account/mfa/enable', { code: hotp(secret, totpStep(Date.now())) });
    expect((await browser.post('/_test/sensitive')).status).toBe(201);

    // Simula verificação há 11 minutos.
    const userId = (await browser.get('/account')).body.data.id as string;
    const app_ = new PrismaClient({ datasourceUrl: process.env.APP_DATABASE_URL });
    await app_.session.updateMany({
      where: { userId },
      data: { mfaVerifiedAt: new Date(Date.now() - 11 * 60_000) },
    });
    await app_.$disconnect();
    const stale = await browser.post('/_test/sensitive');
    expect(stale.status).toBe(401);
    expect(stale.body.code).toBe('STEP_UP_REQUIRED');

    expect(
      (await browser.post('/auth/mfa/verify', { code: hotp(secret, totpStep(Date.now()) + 1) })).status,
    ).toBe(200);
    expect((await browser.post('/_test/sensitive')).status).toBe(201);
  });

  it('sessões: lista as próprias, revoga outra; sessão alheia responde 404', async () => {
    const a = await verifiedUser();
    await login(a.browser, a.email);
    const other = await new Browser(app).primeCsrf();
    await login(other, a.email);

    const list = await a.browser.get('/account/sessions');
    expect(list.body.data).toHaveLength(2);
    const target = list.body.data.find((s: { current: boolean }) => !s.current);
    expect((await a.browser.delete(`/account/sessions/${target.id}`)).status).toBe(200);
    expect((await other.get('/account')).status).toBe(401);

    const b = await verifiedUser();
    await login(b.browser, b.email);
    const own = (await a.browser.get('/account/sessions')).body.data[0].id;
    expect((await b.browser.delete(`/account/sessions/${own}`)).status).toBe(404);
    expect((await a.browser.get('/account')).status).toBe(200);
  });

  it('nenhum token ou senha aparece nos logs da aplicação', async () => {
    // Coberto pela redação (redact.test.ts) e pelo serializer de requisição sem corpo nem cabeçalhos;
    // aqui garantimos que a resposta de erro também não ecoa o que foi enviado.
    const browser = await new Browser(app).primeCsrf();
    const res = await browser.post('/auth/password/reset', {
      token: 'x'.repeat(43),
      newPassword: 'uma senha nova e longa',
    });
    expect(res.body.code).toBe('TOKEN_INVALID');
    expect(JSON.stringify(res.body)).not.toContain('x'.repeat(43));
    expect(JSON.stringify(res.body)).not.toContain('uma senha nova');
  });
});

describe('MFA: limite de códigos errados', () => {
  it('5 códigos errados em 15 min → a 6ª tentativa é recusada com 429', async () => {
    applyTestEnv();
    const app = await createTestApp();
    const redis = new Redis(process.env.REDIS_URL!);
    try {
      const keys = await redis.keys('crm:rl:*');
      if (keys.length) await redis.del(...keys);
      const address = `limite${Date.now()}@example.com`;
      const browser = await new Browser(app).primeCsrf();
      await browser.post('/auth/signup', { email: address, password: PASSWORD, fullName: 'Lia' });
      const worker = new PrismaClient({ datasourceUrl: process.env.WORKER_DATABASE_URL });
      const row = await worker.notification.findFirstOrThrow({ where: { recipient: address } });
      await worker.$disconnect();
      const token = JSON.parse(
        open(
          parseKeyring(process.env.ENCRYPTION_KEYS!),
          Buffer.from((row.payload as { sealed: string }).sealed, 'base64'),
          `notifications.payload:${row.id}`,
        ).toString(),
      ).token as string;
      await browser.post('/auth/verify-email', { token });
      await browser.post('/auth/login', { email: address, password: PASSWORD });
      const setup = await browser.post('/account/mfa/setup');
      const secret = base32Decode(setup.body.data.secret);
      const good = hotp(secret, totpStep(Date.now()));
      const wrong = good === '000000' ? '000001' : '000000';
      for (let i = 0; i < 5; i++) {
        expect((await browser.post('/account/mfa/enable', { code: wrong })).body.code).toBe(
          'MFA_CODE_INVALID',
        );
      }
      expect((await browser.post('/account/mfa/enable', { code: good })).status).toBe(429);
    } finally {
      redis.disconnect();
      await app.close();
    }
  });
});
