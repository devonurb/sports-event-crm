import { parseKeyring, seal } from '@crm/crypto';
import { uuidv7 } from '@crm/shared-types';
import { randomBytes } from 'node:crypto';
import type pg from 'pg';
import { createPool } from '../src/db.js';
import { afterAll, beforeAll, describe, expect, it, inject } from 'vitest';
import type { RenderedEmail } from '../src/email/templates.js';
import { OutboxDispatcher, type Mailer } from '../src/outbox/dispatcher.js';

const keyring = parseKeyring(`1:${randomBytes(32).toString('base64')}`);
const silent = { info: () => undefined, warn: () => undefined, error: () => undefined };
const token = randomBytes(32).toString('base64url');

class FakeMailer implements Mailer {
  sent: (RenderedEmail & { to: string })[] = [];
  failNext = 0;
  async send(message: RenderedEmail & { to: string }) {
    if (this.failNext > 0) {
      this.failNext--;
      throw new Error('SMTP 451 temporário para ana@example.com');
    }
    this.sent.push(message);
  }
}

describe('outbox de e-mails (worker)', () => {
  let app: pg.Pool; // papel da API: grava e-mail de plataforma, não lê
  let worker: pg.Pool; // papel do worker: despacha

  beforeAll(() => {
    app = createPool(inject('appDatabaseUrl'));
    worker = createPool(inject('workerDatabaseUrl'));
  });

  afterAll(async () => {
    await app.end();
    await worker.end();
  });

  async function enqueue(template: string, recipient: string, secrets?: Record<string, string>) {
    const id = uuidv7();
    const payload: Record<string, unknown> = { data: { firstName: 'Ana' } };
    if (secrets)
      payload.sealed = seal(keyring, JSON.stringify(secrets), `notifications.payload:${id}`).toString(
        'base64',
      );
    // Mesmo INSERT sem RETURNING da API (política platform_notification_insert).
    await app.query(
      `INSERT INTO notifications (id, organization_id, channel, template, recipient, payload)
       VALUES ($1, NULL, 'EMAIL', $2, $3, $4)`,
      [id, template, recipient, payload],
    );
    return id;
  }

  const row = async (id: string) =>
    (
      await worker.query(
        'SELECT status, attempts, last_error, payload, next_attempt_at FROM notifications WHERE id = $1',
        [id],
      )
    ).rows[0];

  it('a API grava mas não lê e-mails da plataforma', async () => {
    const id = await enqueue('password_changed', 'leitura@example.com');
    const visible = await app.query('SELECT id FROM notifications WHERE id = $1', [id]);
    expect(visible.rowCount).toBe(0);
  });

  it('envia, marca SENT e apaga o segredo selado', async () => {
    const mailer = new FakeMailer();
    const dispatcher = new OutboxDispatcher(worker, mailer, silent, {
      keyring,
      webBaseUrl: 'https://painel.example',
      maxAttempts: 3,
    });
    const id = await enqueue('email_verification', 'ana@example.com', { token });
    await dispatcher.runOnce();
    const message = mailer.sent.find((m) => m.to === 'ana@example.com')!;
    expect(message.text).toContain(`https://painel.example/verificar-email#token=${token}`);
    const after = await row(id);
    expect(after.status).toBe('SENT');
    expect(after.payload.sealed).toBeUndefined();
    expect(after.payload.data).toEqual({ firstName: 'Ana' });
  });

  it('falha temporária: nova tentativa com recuo, sem gravar a mensagem do SMTP; desiste após o máximo', async () => {
    const mailer = new FakeMailer();
    // Relógio do teste um pouco à frente do banco, para a linha recém-criada já estar vencida.
    let now = new Date(Date.now() + 5_000);
    const dispatcher = new OutboxDispatcher(worker, mailer, silent, {
      keyring,
      webBaseUrl: 'https://painel.example',
      maxAttempts: 2,
      now: () => now,
    });
    const id = await enqueue('password_reset', 'bia@example.com', { token });
    mailer.failNext = 2;
    await dispatcher.runOnce();
    let state = await row(id);
    expect(state).toMatchObject({ status: 'QUEUED', attempts: 1, last_error: 'Error' });
    expect(JSON.stringify(state)).not.toContain('ana@example.com');
    expect(state.next_attempt_at.getTime()).toBeGreaterThan(now.getTime());

    // Antes do recuo, não tenta de novo.
    await dispatcher.runOnce();
    expect((await row(id)).attempts).toBe(1);

    now = new Date(now.getTime() + 60_000);
    await dispatcher.runOnce();
    state = await row(id);
    expect(state).toMatchObject({ status: 'FAILED', attempts: 2 });
    expect(state.payload.sealed).toBeUndefined();
    expect(mailer.sent.some((m) => m.to === 'bia@example.com')).toBe(false);
  });

  it('selo de outra notificação não abre (AAD) e falha de forma permanente', async () => {
    const mailer = new FakeMailer();
    const dispatcher = new OutboxDispatcher(worker, mailer, silent, {
      keyring,
      webBaseUrl: 'https://painel.example',
      maxAttempts: 5,
    });
    const id = uuidv7();
    const foreign = seal(keyring, JSON.stringify({ token }), `notifications.payload:${uuidv7()}`).toString(
      'base64',
    );
    await app.query(
      `INSERT INTO notifications (id, organization_id, channel, template, recipient, payload)
       VALUES ($1, NULL, 'EMAIL', 'email_verification', 'cola@example.com', $2)`,
      [id, { data: {}, sealed: foreign }],
    );
    await dispatcher.runOnce();
    expect(await row(id)).toMatchObject({ status: 'FAILED', attempts: 1 });
    expect(mailer.sent).toHaveLength(0);
  });

  it('dois despachantes concorrentes não enviam o mesmo e-mail duas vezes', async () => {
    const mailer = new FakeMailer();
    const make = () =>
      new OutboxDispatcher(worker, mailer, silent, {
        keyring,
        webBaseUrl: 'https://painel.example',
        maxAttempts: 3,
      });
    const recipients = Array.from({ length: 10 }, (_, i) => `lote${i}@example.com`);
    for (const r of recipients) await enqueue('password_changed', r);
    await Promise.all([make().runOnce(50), make().runOnce(50), make().runOnce(50)]);
    const delivered = mailer.sent
      .filter((m) => m.to.startsWith('lote'))
      .map((m) => m.to)
      .sort();
    expect(delivered).toEqual([...recipients].sort());
  });
});

describe('expiração de reservas (worker)', () => {
  it('o papel do worker executa a expiração em lotes', async () => {
    const pool = createPool(inject('workerDatabaseUrl'));
    try {
      const { ReservationExpiry } = await import('../src/reservations/expiry.js');
      const expiry = new ReservationExpiry(pool, silent as never);
      expect(await expiry.runOnce()).toBe(0);
    } finally {
      await pool.end();
    }
  });
});
