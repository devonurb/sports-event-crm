import { open, parseKeyring } from '@crm/crypto';
import { PrismaClient } from '@prisma/client';
import { Writable } from 'node:stream';
import { afterEach, describe, expect, it } from 'vitest';
import { logDestination } from '../../src/common/logging/logger.module';
import { Browser } from '../support/browser';
import { createTestApp } from '../support/create-test-app';
import { applyTestEnv } from '../support/test-env';

const PASSWORD = 'senha de teste bem comprida';

async function tokenFor(recipient: string, template: string): Promise<string> {
  const worker = new PrismaClient({ datasourceUrl: process.env.WORKER_DATABASE_URL });
  const row = await worker.notification.findFirstOrThrow({
    where: { recipient, template },
    orderBy: { createdAt: 'desc' },
  });
  await worker.$disconnect();
  const sealed = Buffer.from((row.payload as { sealed: string }).sealed, 'base64');
  return JSON.parse(
    open(parseKeyring(process.env.ENCRYPTION_KEYS!), sealed, `notifications.payload:${row.id}`).toString(),
  ).token as string;
}

describe('endurecimento da autenticação', () => {
  const savedRedis = process.env.REDIS_URL;
  const savedLevel = process.env.LOG_LEVEL;

  afterEach(() => {
    process.env.REDIS_URL = savedRedis;
    process.env.LOG_LEVEL = savedLevel;
    logDestination.stream = undefined;
  });

  it('Redis fora do ar: login responde 503 (fail-closed), sem conferir senha', async () => {
    process.env.REDIS_URL = 'redis://127.0.0.1:1/0';
    applyTestEnv();
    const app = await createTestApp();
    try {
      const browser = await new Browser(app).primeCsrf();
      const res = await browser.post('/auth/login', { email: 'ana@example.com', password: PASSWORD });
      expect(res.status).toBe(503);
      expect(res.body.code).toBe('SERVICE_UNAVAILABLE');
    } finally {
      await app.close();
    }
  });

  it('nenhum token, senha, cookie ou e-mail aparece nos logs de um fluxo completo', async () => {
    const lines: string[] = [];
    logDestination.stream = new Writable({
      write(chunk, _enc, done) {
        lines.push(String(chunk));
        done();
      },
    });
    process.env.LOG_LEVEL = 'trace';
    applyTestEnv();
    const app = await createTestApp();
    const address = `logs${Date.now()}@example.com`;
    try {
      const browser = await new Browser(app).primeCsrf();
      await browser.post('/auth/signup', { email: address, password: PASSWORD, fullName: 'Rita Log' });
      const verify = await tokenFor(address, 'email_verification');
      await browser.post('/auth/verify-email', { token: verify });
      await browser.post('/auth/login', { email: address, password: 'senha errada mas longa' });
      await browser.post('/auth/login', { email: address, password: PASSWORD });
      const session = browser.cookies.get('__Host-sid')!;
      const csrf = browser.cookies.get('__Host-csrf')!;
      await browser.get('/account');
      await browser.post('/auth/password/forgot', { email: address });
      const reset = await tokenFor(address, 'password_reset');
      await browser.post('/auth/password/reset', { token: reset, newPassword: 'outra senha muito longa' });

      const output = lines.join('');
      expect(output.length).toBeGreaterThan(0);
      for (const secret of [PASSWORD, 'outra senha muito longa', verify, reset, session, csrf, address]) {
        expect(output).not.toContain(secret);
      }
    } finally {
      await app.close();
    }
  });
});
