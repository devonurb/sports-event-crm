import type { NestExpressApplication } from '@nestjs/platform-express';
import { createHash } from 'node:crypto';
import { uuidv7 } from '@crm/shared-types';
import { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Prisma } from '@prisma/client';
import { TenantDb } from '../../src/database/tenant-db';
import { createTestApp } from '../support/create-test-app';
import { Browser } from '../support/browser';
import { addMember, createOrganization, type TestOrganization } from '../support/team';

const brl = (amount: number) => ({ amount, currency: 'BRL' });
const slugOf = () => `evento-${uuidv7().replace(/-/g, '').slice(-10)}`;
const DAY = 86_400_000;

const REGULATION = '# Regulamento\n\nA largada é às 7h. Percurso sinalizado e cronometrado por chip.';
const WAIVER = '# Termo de responsabilidade\n\nDeclaro estar apto a participar da prova.';
const PRIVACY = '# Aviso de privacidade\n\nSeus dados servem para a inscrição e a classificação.';

describe('Preços, documentos, publicação e página pública (S4)', () => {
  let app: NestExpressApplication;
  let redis: Redis;
  let db: TenantDb;
  let org: TestOrganization;
  let base: string;

  const pub = (path: string) => request(app.getHttpServer()).get(`/api/v1/public${path}`);
  /** Visitante anônimo: o navegador pega o token CSRF anônimo antes de enviar (API §2.8). */
  let visitor: Browser;
  const pubPost = (path: string, body: object) => visitor.post(`/public${path}`, body);

  beforeAll(async () => {
    app = await createTestApp();
    redis = new Redis(process.env.REDIS_URL!);
    db = app.get(TenantDb);
    org = await createOrganization(app);
    base = `/orgs/${org.slug}/events`;
    visitor = new Browser(app);
    expect((await visitor.get('/auth/csrf')).status).toBe(200);
  });

  afterAll(async () => {
    await app.close();
    redis.disconnect();
  });

  /** Acesso direto ao banco no contexto da organização (como o app, sujeito à RLS). */
  const asOrg = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) =>
    db.run({ organizationId: org.id, userId: null }, work);

  beforeEach(async () => {
    const keys = [...(await redis.keys('crm:rl:*')), ...(await redis.keys('crm:pub:*'))];
    if (keys.length) await redis.del(...keys);
  });

  /** Corrida 5/10 km com inscrições abertas desde ontem. */
  const createEvent = async () => {
    const res = await org.owner.browser.post(base, {
      name: 'Corrida da Cidade',
      timezone: 'America/Sao_Paulo',
      startsAt: '2027-05-16T10:00:00.000Z',
      venue: { name: 'Parque Central', city: 'Curitiba', state: 'PR' },
      registrationOpensAt: new Date(Date.now() - DAY).toISOString(),
      registrationClosesAt: '2027-05-10T23:00:00.000Z',
      slug: slugOf(),
      sportSlug: 'road-running',
      templateKey: 'corrida-5k-10k',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const event = res.body.data as { id: string; version: number; slug: string };
    const divisions = await org.owner.browser.get(`${base}/${event.id}/divisions`);
    const [fiveK, tenK] = divisions.body.data as { id: string; name: string }[];
    return { ...event, fiveK: fiveK!, tenK: tenK! };
  };

  const addDocuments = async (eventId: string) => {
    for (const [kind, title, bodyMarkdown] of [
      ['REGULATION', 'Regulamento', REGULATION],
      ['LIABILITY_WAIVER', 'Termo de responsabilidade', WAIVER],
      ['PRIVACY_POLICY', 'Aviso de privacidade', PRIVACY],
    ] as const) {
      const res = await org.owner.browser.post(`${base}/${eventId}/documents`, { kind, title, bodyMarkdown });
      expect(res.status, JSON.stringify(res.body)).toBe(201);
    }
  };

  const addBatch = async (eventId: string, divisionId: string, body: object) => {
    const res = await org.owner.browser.post(`${base}/${eventId}/divisions/${divisionId}/batches`, body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.data as { id: string; version: number; current: boolean };
  };

  const currentVersion = async (eventId: string) =>
    ((await org.owner.browser.get(`${base}/${eventId}`)).body.data as { version: number }).version;

  const publish = async (eventId: string) =>
    org.owner.browser.send('POST', `${base}/${eventId}/publish`, undefined, {
      'If-Match': `"${await currentVersion(eventId)}"`,
    });

  it('não publica sem lote, regulamento, termo e aviso de privacidade; o rascunho não é público', async () => {
    const event = await createEvent();
    const check = await org.owner.browser.get(`${base}/${event.id}/publication-check`);
    expect(check.status).toBe(200);
    expect(check.body.data.ready).toBe(false);
    expect(check.body.data.missing.map((m: { code: string }) => m.code)).toEqual([
      'MISSING_BATCH',
      'MISSING_REGULATION',
      'MISSING_LIABILITY_WAIVER',
      'MISSING_PRIVACY_POLICY',
    ]);

    const refused = await publish(event.id);
    expect(refused.status).toBe(422);
    expect(refused.body.errors.map((e: { code: string }) => e.code)).toContain('MISSING_REGULATION');
    expect((await pub(`/events/${event.slug}`)).status).toBe(404);

    // Sem If-Match: 428.
    expect((await org.owner.browser.post(`${base}/${event.id}/publish`)).status).toBe(428);

    await addBatch(event.id, event.tenK.id, { name: '1º lote', price: brl(10000) });
    await addDocuments(event.id);
    const ok = await publish(event.id);
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data).toMatchObject({ status: 'PUBLISHED', situation: 'OPEN' });
    expect(ok.body.data.publishedAt).not.toBeNull();
    expect((await publish(event.id)).status).toBe(422);
  });

  it('lote vigente segue a ordem e o saldo; edição exige If-Match; o inventário acompanha', async () => {
    const event = await createEvent();
    const url = `${base}/${event.id}/divisions/${event.tenK.id}/batches`;
    const first = await addBatch(event.id, event.tenK.id, {
      name: '1º lote',
      price: brl(8000),
      quantity: 100,
    });
    const second = await addBatch(event.id, event.tenK.id, {
      name: '2º lote',
      price: brl(9000),
      sortOrder: 1,
    });
    expect(first.current).toBe(true);
    expect(second.current).toBe(false);

    const dup = await org.owner.browser.post(url, { name: '1º LOTE', price: brl(1) });
    expect(dup.body.errors[0].code).toBe('NAME_TAKEN');

    expect((await org.owner.browser.patch(`${url}/${first.id}`, { active: false })).status).toBe(428);
    const off = await org.owner.browser.patch(
      `${url}/${first.id}`,
      { active: false },
      { 'If-Match': `"${first.version}"` },
    );
    expect(off.status).toBe(200);
    const list = await org.owner.browser.get(url);
    expect(list.body.data.map((b: { name: string; current: boolean }) => [b.name, b.current])).toEqual([
      ['1º lote', false],
      ['2º lote', true],
    ]);

    const inventory = await asOrg((tx) => tx.inventory.findMany({ where: { eventId: event.id } }));
    const scopes = inventory.map((r) => `${r.scope}:${r.capacity ?? '∞'}`).sort();
    expect(scopes).toContain('BATCH:100');
    expect(scopes.filter((s) => s.startsWith('DIVISION:'))).toHaveLength(2);
    expect(scopes.filter((s) => s.startsWith('EVENT:'))).toHaveLength(1);

    const gone = await org.owner.browser.delete(`${url}/${second.id}`, { 'If-Match': `"${second.version}"` });
    expect(gone.status).toBe(204);
    expect(await asOrg((tx) => tx.inventory.count({ where: { scope: 'BATCH', scopeId: second.id } }))).toBe(
      0,
    );
  });

  it('documento guarda versões imutáveis com hash do conteúdo', async () => {
    const event = await createEvent();
    const url = `${base}/${event.id}/documents`;
    const created = await org.owner.browser.post(url, {
      kind: 'REGULATION',
      title: 'Regulamento',
      bodyMarkdown: REGULATION,
    });
    expect(created.status).toBe(201);
    const doc = created.body.data;
    expect(doc.currentVersion.contentHash).toBe(createHash('sha256').update(REGULATION).digest('hex'));

    const dup = await org.owner.browser.post(url, {
      kind: 'REGULATION',
      title: 'Outro',
      bodyMarkdown: REGULATION,
    });
    expect(dup.body.errors[0].code).toBe('DOCUMENT_EXISTS');
    const same = await org.owner.browser.post(`${url}/${doc.id}/versions`, { bodyMarkdown: REGULATION });
    expect(same.body.errors[0].code).toBe('DOCUMENT_UNCHANGED');

    const v2 = await org.owner.browser.post(`${url}/${doc.id}/versions`, {
      bodyMarkdown: `${REGULATION}\n\nKit entregue na véspera.`,
    });
    expect(v2.status).toBe(201);
    expect(v2.body.data.versions.map((v: { version: number }) => v.version)).toEqual([1, 2]);
    expect(v2.body.data.currentVersion.version).toBe(2);

    // A versão 1 não muda nem no banco (gatilho de imutabilidade).
    await expect(
      asOrg((tx) =>
        tx.documentVersion.update({ where: { id: doc.currentVersion.id }, data: { bodyMarkdown: 'x' } }),
      ),
    ).rejects.toThrow();
  });

  it('página pública: cache, faixas sem números exatos, pausa e documento imutável', async () => {
    const event = await createEvent();
    await addBatch(event.id, event.tenK.id, { name: '1º lote', price: brl(12000), quantity: 500 });
    await addDocuments(event.id);
    expect((await publish(event.id)).status).toBe(200);

    const page = await pub(`/events/${event.slug}`);
    expect(page.status, JSON.stringify(page.body)).toBe(200);
    expect(page.headers['cache-control']).toMatch(/^public, max-age=30/);
    const data = page.body.data;
    expect(data).toMatchObject({ slug: event.slug, situation: 'OPEN', organization: { name: org.slug } });
    const ten = data.divisions.find((d: { id: string }) => d.id === event.tenK.id);
    expect(ten).toMatchObject({ availability: 'AVAILABLE', batch: { name: '1º lote', price: brl(12000) } });
    const five = data.divisions.find((d: { id: string }) => d.id === event.fiveK.id);
    expect(five).toMatchObject({ availability: 'UNAVAILABLE', batch: null });
    expect(data.documents).toHaveLength(3);
    // Nada de números de venda ou capacidade, nem dados internos.
    const text = JSON.stringify(page.body);
    for (const key of [
      'capacity',
      'quantity',
      'sold',
      'reserved',
      'remaining',
      'organizationId',
      'version',
    ]) {
      expect(text, key).not.toContain(`"${key}"`);
    }
    expect(text).not.toContain('"500"');

    // Segunda leitura vem do cache: abaixo de 200 ms.
    const started = performance.now();
    const cached = await pub(`/events/${event.slug}`);
    expect(cached.status).toBe(200);
    expect(performance.now() - started).toBeLessThan(200);
    expect(await redis.exists(`crm:pub:event:${event.slug}`)).toBe(1);

    const availability = await pub(`/events/${event.slug}/availability`);
    expect(availability.body.data.situation).toBe('OPEN');
    expect(availability.headers['cache-control']).toMatch(/max-age=5/);

    const form = await pub(`/events/${event.slug}/form`);
    expect(form.status).toBe(200);
    expect(form.body.data[0].fields.map((f: { key: string }) => f.key)).toEqual(['shirtSize', 'team']);

    const doc = await pub(`/documents/${data.documents[0].versionId}`);
    expect(doc.status).toBe(200);
    expect(doc.headers['cache-control']).toContain('immutable');
    expect(doc.body.data.bodyMarkdown.length).toBeGreaterThan(20);
    expect((await pub(`/documents/${uuidv7()}`)).status).toBe(404);

    // Pausar invalida o cache da página.
    const paused = await org.owner.browser.send('POST', `${base}/${event.id}/pause`, undefined, {
      'If-Match': `"${await currentVersion(event.id)}"`,
    });
    expect(paused.status).toBe(200);
    expect(paused.body.data.situation).toBe('PAUSED');
    expect((await pub(`/events/${event.slug}`)).body.data.situation).toBe('PAUSED');
    const quoteWhilePaused = await pubPost(`/events/${event.slug}/quote`, {
      items: [{ divisionId: event.tenK.id }],
    });
    expect(quoteWhilePaused.status).toBe(422);
    expect(quoteWhilePaused.body.code).toBe('REGISTRATION_CLOSED');
    const resumed = await org.owner.browser.send('POST', `${base}/${event.id}/resume`, undefined, {
      'If-Match': `"${await currentVersion(event.id)}"`,
    });
    expect(resumed.body.data.situation).toBe('OPEN');

    // Esgotar o lote: a faixa muda, o número não aparece.
    await asOrg((tx) =>
      tx.inventory.updateMany({ where: { eventId: event.id, scope: 'BATCH' }, data: { sold: 460 } }),
    );
    await redis.del(`crm:pub:event:${event.slug}`);
    const few = await pub(`/events/${event.slug}`);
    expect(few.body.data.divisions.find((d: { id: string }) => d.id === event.tenK.id).availability).toBe(
      'FEW_LEFT',
    );
    await asOrg((tx) =>
      tx.inventory.updateMany({ where: { eventId: event.id, scope: 'BATCH' }, data: { sold: 500 } }),
    );
    await redis.del(`crm:pub:event:${event.slug}`);
    const out = await pub(`/events/${event.slug}`);
    expect(out.body.data.situation).toBe('SOLD_OUT');

    expect((await pub('/events/NAO-EXISTE')).status).toBe(404);
    expect((await pub(`/events/${slugOf()}`)).status).toBe(404);
  });

  it('cotação aplica lote, categoria, cupom e taxa repassada com arredondamento por item', async () => {
    const event = await createEvent();
    await addBatch(event.id, event.tenK.id, { name: '1º lote', price: brl(9999) });
    await addBatch(event.id, event.fiveK.id, { name: '1º lote', price: brl(5000) });
    await addDocuments(event.id);
    // Categoria de inscrição com preço próprio (ex.: 60+ com desconto fixo de tabela).
    const senior = await org.owner.browser.post(`${base}/${event.id}/divisions/${event.tenK.id}/categories`, {
      kind: 'ENTRY',
      name: 'Inscrição 60+',
      priceOverride: brl(4999),
    });
    expect(senior.status, JSON.stringify(senior.body)).toBe(201);
    expect(senior.body.data.currentVersion.priceOverride).toEqual(brl(4999));
    const badPrice = await org.owner.browser.post(
      `${base}/${event.id}/divisions/${event.tenK.id}/categories`,
      {
        kind: 'CLASSIFICATION',
        group: 'faixa',
        name: 'Faixa com preço',
        priceOverride: brl(1),
      },
    );
    expect(badPrice.status).toBe(400);
    expect((await publish(event.id)).status).toBe(200);

    // Taxa de 3,33% repassada ao atleta.
    await asOrg(async (tx) => {
      await tx.organization.update({ where: { id: org.id }, data: { platformFeeBps: 333 } });
      await tx.event.update({ where: { id: event.id }, data: { passServiceFeeToBuyer: true } });
    });

    const coupon = await org.owner.browser.post(`${base}/${event.id}/coupons`, {
      code: 'amigos10',
      type: 'PERCENT',
      value: 1000,
      divisionIds: [event.tenK.id],
    });
    expect(coupon.status, JSON.stringify(coupon.body)).toBe(201);
    expect(coupon.body.data.code).toBe('AMIGOS10');

    const res = await pubPost(`/events/${event.slug}/quote`, {
      items: [
        { divisionId: event.tenK.id },
        { divisionId: event.fiveK.id },
        { divisionId: event.tenK.id, categoryId: senior.body.data.id },
      ],
      couponCode: 'Amigos10',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const q = res.body.data;
    // 10 km: 99,99 − 9,99 (10% para baixo) = 90,00; taxa 3,33% = 2,997 → 3,00 (para cima).
    expect(q.items[0]).toMatchObject({
      unitPrice: brl(9999),
      discount: brl(999),
      serviceFee: brl(300),
      total: brl(9300),
    });
    // 5 km: fora do cupom; taxa 3,33% de 50,00 = 1,665 → 1,67.
    expect(q.items[1]).toMatchObject({
      unitPrice: brl(5000),
      discount: brl(0),
      serviceFee: brl(167),
      total: brl(5167),
    });
    // 60+: 49,99 − 4,99 = 45,00; taxa 1,4985 → 1,50.
    expect(q.items[2]).toMatchObject({
      unitPrice: brl(4999),
      discount: brl(499),
      serviceFee: brl(150),
      total: brl(4650),
    });
    expect(q.total).toEqual(brl(9300 + 5167 + 4650));
    expect(q.coupon).toEqual({ code: 'AMIGOS10', applied: true });

    const unknown = await pubPost(`/events/${event.slug}/quote`, {
      items: [{ divisionId: event.tenK.id }],
      couponCode: 'NAOEXISTE',
    });
    expect(unknown.status).toBe(422);
    expect(unknown.body.code).toBe('COUPON_INVALID');

    const fiveOnly = await pubPost(`/events/${event.slug}/quote`, {
      items: [{ divisionId: event.fiveK.id }],
      couponCode: 'AMIGOS10',
    });
    expect(fiveOnly.body.errors[0].code).toBe('NOT_APPLICABLE');

    const wrongCategory = await pubPost(`/events/${event.slug}/quote`, {
      items: [{ divisionId: event.fiveK.id, categoryId: senior.body.data.id }],
    });
    expect(wrongCategory.body.errors[0].code).toBe('CATEGORY_UNKNOWN');

    const elig = await pubPost(`/events/${event.slug}/eligibility`, {
      birthDate: '1990-05-16',
      sportSex: 'F',
    });
    expect(elig.status, JSON.stringify(elig.body)).toBe(200);
    expect(elig.body.data.map((d: { available: string }) => d.available)).toEqual(['AVAILABLE', 'AVAILABLE']);
  });

  it('cupom: código único, If-Match e auditoria com antes e depois; quem não tem permissão não mexe', async () => {
    const event = await createEvent();
    const url = `${base}/${event.id}/coupons`;
    const created = await org.owner.browser.post(url, {
      code: 'VIP',
      type: 'FIXED',
      value: 1500,
      maxUses: 10,
    });
    expect(created.status).toBe(201);
    const dup = await org.owner.browser.post(url, { code: 'vip', type: 'PERCENT', value: 100 });
    expect(dup.body.errors[0].code).toBe('CODE_TAKEN');

    const updated = await org.owner.browser.patch(
      `${url}/${created.body.data.id}`,
      { value: 2000 },
      { 'If-Match': `"${created.body.data.version}"` },
    );
    expect(updated.status, JSON.stringify(updated.body)).toBe(200);
    expect(updated.body.data.value).toBe(2000);

    const logs = await org.owner.browser.get(`/orgs/${org.slug}/audit-logs?action=coupons.update&limit=10`);
    const entry = logs.body.data.find((l: { entityId: string }) => l.entityId === created.body.data.id);
    expect(entry.metadata.before).toMatchObject({ code: 'VIP', value: 1500 });
    expect(entry.metadata.after).toMatchObject({ code: 'VIP', value: 2000 });

    const viewer = await addMember(app, org, 'checkin');
    expect((await viewer.browser.get(url)).status).toBe(200);
    expect((await viewer.browser.post(url, { code: 'HACK', type: 'FIXED', value: 1 })).status).toBe(403);
  });
});
