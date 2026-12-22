import type { NestExpressApplication } from '@nestjs/platform-express';
import { uuidv7 } from '@crm/shared-types';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../../src/database/prisma.service';
import { TenantDb } from '../../src/database/tenant-db';
import { createTestApp } from '../support/create-test-app';
import { Browser } from '../support/browser';
import { addMember, createOrganization, type TestOrganization } from '../support/team';

const brl = (amount: number) => ({ amount, currency: 'BRL' });
const slugOf = () => `evento-${uuidv7().replace(/-/g, '').slice(-10)}`;
const DAY = 86_400_000;
const YEAR = new Date().getFullYear();
/** Nascido em 15/jan: hoje tem `age` anos completos. */
const born = (age: number) => `${YEAR - age}-01-15`;

/** CPF válido aleatório (dígitos verificadores calculados). */
function cpf(): string {
  const d = Array.from({ length: 9 }, () => Math.floor(Math.random() * 10));
  if (d.every((x) => x === d[0])) d[0] = (d[0]! + 1) % 10;
  for (const len of [9, 10]) {
    const sum = d.slice(0, len).reduce((acc, x, i) => acc + x * (len + 1 - i), 0);
    const r = (sum * 10) % 11;
    d.push(r === 10 ? 0 : r);
  }
  return d.join('');
}

const person = (fullName: string, age: number, extra: Record<string, unknown> = {}) => ({
  fullName,
  birthDate: born(age),
  sportSex: 'F',
  document: { type: 'CPF', number: cpf() },
  ...extra,
});

let ipCounter = 0;
const nextIp = () => `198.51.100.${(ipCounter++ % 250) + 1}`;

describe('Pedido público e inscrições (S5)', () => {
  let app: NestExpressApplication;
  let redis: Redis;
  let db: TenantDb;
  let prisma: PrismaService;
  let org: TestOrganization;
  let base: string;
  let visitor: Browser;

  beforeAll(async () => {
    app = await createTestApp();
    redis = new Redis(process.env.REDIS_URL!);
    db = app.get(TenantDb);
    prisma = app.get(PrismaService);
    org = await createOrganization(app);
    base = `/orgs/${org.slug}/events`;
    visitor = new Browser(app);
    expect((await visitor.get('/auth/csrf')).status).toBe(200);
  });

  afterAll(async () => {
    await app.close();
    redis.disconnect();
  });

  beforeEach(async () => {
    const keys = [...(await redis.keys('crm:rl:*')), ...(await redis.keys('crm:pub:*'))];
    if (keys.length) await redis.del(...keys);
  });

  const asOrg = <T>(work: (tx: Prisma.TransactionClient) => Promise<T>) =>
    db.run({ organizationId: org.id, userId: null }, work);

  const order = (slug: string, body: object, key: string = uuidv7(), ip = nextIp()) =>
    visitor.send('POST', `/public/events/${slug}/orders`, body, {
      'Idempotency-Key': key,
      'X-Forwarded-For': ip,
    });

  interface Published {
    id: string;
    slug: string;
    fiveK: { id: string };
    tenK: { id: string };
    versions: string[];
  }

  /** Corrida 5/10 km publicada: 10 km pago (R$ 100), 5 km gratuito, com limite de vagas opcional. */
  const publishRace = async (
    opts: { tenKQuantity?: number; fiveKQuantity?: number } = {},
  ): Promise<Published> => {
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
    const event = res.body.data as { id: string; slug: string };
    const [fiveK, tenK] = (await org.owner.browser.get(`${base}/${event.id}/divisions`)).body.data as {
      id: string;
    }[];
    for (const [division, price, quantity] of [
      [tenK!, 10000, opts.tenKQuantity],
      [fiveK!, 0, opts.fiveKQuantity],
    ] as const) {
      const b = await org.owner.browser.post(`${base}/${event.id}/divisions/${division.id}/batches`, {
        name: '1º lote',
        price: brl(price),
        ...(quantity !== undefined && { quantity }),
      });
      expect(b.status, JSON.stringify(b.body)).toBe(201);
    }
    for (const [kind, title] of [
      ['REGULATION', 'Regulamento'],
      ['LIABILITY_WAIVER', 'Termo de responsabilidade'],
      ['PRIVACY_POLICY', 'Aviso de privacidade'],
    ] as const) {
      const d = await org.owner.browser.post(`${base}/${event.id}/documents`, {
        kind,
        title,
        bodyMarkdown: `# ${title}\n\nTexto do documento ${title} para os participantes.`,
      });
      expect(d.status, JSON.stringify(d.body)).toBe(201);
    }
    const version = ((await org.owner.browser.get(`${base}/${event.id}`)).body.data as { version: number })
      .version;
    const pub = await org.owner.browser.send('POST', `${base}/${event.id}/publish`, undefined, {
      'If-Match': `"${version}"`,
    });
    expect(pub.status, JSON.stringify(pub.body)).toBe(200);
    const page = await visitor.get(`/public/events/${event.slug}`);
    const versions = (page.body.data.documents as { versionId: string }[]).map((d) => d.versionId);
    return { ...event, fiveK: fiveK!, tenK: tenK!, versions };
  };

  const consents = (versions: string[], pairs: [string, string][]) =>
    pairs.flatMap(([participantRef, grantedByRef]) =>
      versions.map((documentVersionId) => ({ documentVersionId, participantRef, grantedByRef })),
    );

  const adultOrder = (e: Published, buyer = person('Maria Souza', 40, { email: 'maria@example.com' })) => ({
    buyer,
    items: [{ divisionId: e.tenK.id, participants: [{ ref: 'self', answers: { shirtSize: 'M' } }] }],
    consents: consents(e.versions, [['self', 'self']]),
    paymentMethodHint: 'PIX',
  });

  const inventory = (eventId: string) =>
    asOrg((tx) =>
      tx.inventory.findMany({
        where: { eventId },
        select: { scope: true, scopeId: true, reserved: true, sold: true },
      }),
    );

  it('cria pedido pago: preço do servidor, reservas, código, aceites e e-mail; idempotente', async () => {
    const e = await publishRace();
    const key = uuidv7();
    const body = adultOrder(e);
    const res = await order(e.slug, body, key, '203.0.113.7');
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const data = res.body.data;
    expect(data).toMatchObject({ status: 'OPEN', total: brl(10000), subtotal: brl(10000) });
    expect(data.items).toHaveLength(1);
    expect(data.items[0]).toMatchObject({
      status: 'PENDING',
      participant: 'Maria S.',
      division: '10 km',
      checkinToken: null,
    });
    expect(data.items[0].registrationCode).toMatch(/^[A-Z0-9]+-\d{6}$/);
    const minutes = (Date.parse(data.expiresAt) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(28);
    expect(minutes).toBeLessThanOrEqual(30);

    // Mesma chave e mesmo corpo: mesma resposta, sem novo pedido.
    const replay = await order(e.slug, body, key, '203.0.113.7');
    expect(replay.status).toBe(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    expect(replay.body.data.orderId).toBe(data.orderId);
    // Mesma chave, outro corpo: 422.
    const reused = await order(e.slug, { ...body, marketingOptIn: true }, key, '203.0.113.7');
    expect(reused.status).toBe(422);
    expect(reused.body.code).toBe('IDEMPOTENCY_KEY_REUSED');
    // Sem chave: 400.
    const noKey = await visitor.send('POST', `/public/events/${e.slug}/orders`, body, {});
    expect(noKey.status).toBe(400);

    // Acompanhamento pelo link.
    const tracked = await visitor.get(`/public/orders/${data.publicToken}`);
    expect(tracked.status).toBe(200);
    expect(tracked.body.data.orderId).toBe(data.orderId);
    expect(tracked.headers['cache-control']).toBe('no-store');
    expect((await visitor.get('/public/orders/AAAAAAAAAAAAAAAAAAAAAA')).status).toBe(404);

    const inv = await inventory(e.id);
    const reserved = (scope: string, id: string) =>
      inv.find((r) => r.scope === scope && r.scopeId === id)?.reserved;
    expect(reserved('EVENT', e.id)).toBe(1);
    expect(reserved('DIVISION', e.tenK.id)).toBe(1);
    expect(inv.filter((r) => r.scope === 'BATCH').reduce((s, r) => s + r.reserved, 0)).toBe(1);

    const stored = await asOrg((tx) =>
      tx.order.findUniqueOrThrow({
        where: { id: data.orderId },
        include: {
          items: {
            include: { registration: { include: { holders: true, answers: true, categories: true } } },
          },
          reservations: true,
        },
      }),
    );
    expect(stored.reservations.every((r) => r.status === 'ACTIVE')).toBe(true);
    const registration = stored.items[0]!.registration;
    expect(registration.answers.map((a) => a.value)).toEqual(['M']);
    // Classificação automática: geral feminino e faixa etária.
    expect(registration.categories.every((c) => c.assignedBy === 'SYSTEM')).toBe(true);
    expect(registration.categories.length).toBeGreaterThanOrEqual(2);
    const records = await asOrg((tx) =>
      tx.consentRecord.findMany({ where: { registrationId: registration.id } }),
    );
    expect(records).toHaveLength(3);
    expect(records.every((r) => r.ip === '203.0.113.7' && r.legalBasis === 'CONTRACT')).toBe(true);
    const emails = await asOrg((tx) =>
      tx.notification.findMany({ where: { recipient: 'maria@example.com' } }),
    );
    expect(emails.map((m) => m.template)).toContain('order_created');
    // O documento do participante fica cifrado; nada do CPF em claro.
    const buyer = await asOrg((tx) =>
      tx.participant.findUniqueOrThrow({ where: { id: stored.buyerParticipantId } }),
    );
    expect(Buffer.from(buyer.documentEnc!).toString('utf8')).not.toContain(body.buyer.document.number);
  });

  it('pedido gratuito é confirmado na hora, com QR, e a vaga vira venda', async () => {
    const e = await publishRace();
    const res = await order(e.slug, {
      buyer: person('Ana Lima', 30, { email: 'ana@example.com' }),
      items: [{ divisionId: e.fiveK.id, participants: [{ ref: 'self', answers: { shirtSize: 'P' } }] }],
      consents: consents(e.versions, [['self', 'self']]),
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(res.body.data).toMatchObject({ status: 'PAID', total: brl(0) });
    expect(res.body.data.paidAt).not.toBeNull();
    expect(res.body.data.items[0].status).toBe('CONFIRMED');
    expect(res.body.data.items[0].checkinToken).toMatch(/^[A-Za-z0-9_-]{22,}$/);
    const inv = await inventory(e.id);
    const div = inv.find((r) => r.scope === 'DIVISION' && r.scopeId === e.fiveK.id)!;
    expect(div).toMatchObject({ reserved: 0, sold: 1 });
    const emails = await asOrg((tx) => tx.notification.findMany({ where: { recipient: 'ana@example.com' } }));
    expect(emails.map((m) => m.template)).toEqual(['registration_confirmed']);
    // O token do QR não vai em claro no payload do e-mail.
    expect(JSON.stringify(emails[0]!.payload)).not.toContain(res.body.data.items[0].checkinToken);
  });

  it('menor de idade exige responsável maior no pedido, que aceita os documentos por ele', async () => {
    const e = await publishRace();
    const teen = person('Lucas Souza', 15, { sportSex: 'M' });
    const body = (guardian: boolean, grantor: string) => ({
      buyer: person('Paula Souza', 44, { email: 'paula@example.com' }),
      items: [
        {
          divisionId: e.fiveK.id,
          participants: [
            {
              ref: 'p2',
              person: teen,
              ...(guardian && { guardian: { ref: 'self', relationship: 'MAE' } }),
              answers: { shirtSize: 'PP' },
            },
          ],
        },
      ],
      consents: consents(e.versions, [['p2', grantor]]),
    });
    const noGuardian = await order(e.slug, body(false, 'self'));
    expect(noGuardian.status).toBe(422);
    expect(noGuardian.body.errors.map((x: { code: string }) => x.code)).toContain('GUARDIAN_REQUIRED');
    const wrongGrantor = await order(e.slug, body(true, 'p2'));
    expect(wrongGrantor.status).toBe(422);
    expect(wrongGrantor.body.errors.map((x: { code: string }) => x.code)).toContain('CONSENT_GRANTOR');

    const ok = await order(e.slug, body(true, 'self'));
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const guardianships = await asOrg((tx) =>
      tx.guardianship.findMany({ include: { minor: true, guardian: true } }),
    );
    const g = guardianships.find((x) => x.minor.fullName === 'Lucas Souza')!;
    expect(g.guardian.fullName).toBe('Paula Souza');
    expect(g.relationship).toBe('MAE');
    // Quem concedeu o aceite foi a responsável.
    const regId = (
      await asOrg((tx) =>
        tx.registration.findFirstOrThrow({ where: { code: ok.body.data.items[0].registrationCode } }),
      )
    ).id;
    const records = await asOrg((tx) => tx.consentRecord.findMany({ where: { registrationId: regId } }));
    expect(records.every((r) => r.grantedByParticipantId === g.guardianParticipantId)).toBe(true);
    expect(records.every((r) => r.subjectParticipantId === g.minorParticipantId)).toBe(true);
  });

  it('inelegível, comprador menor e documento desatualizado são recusados com o motivo', async () => {
    const e = await publishRace();
    const kid = await order(e.slug, {
      buyer: person('Rita Melo', 38, { email: 'rita@example.com' }),
      items: [
        {
          divisionId: e.fiveK.id,
          participants: [
            {
              ref: 'k',
              person: person('Bia Melo', 12),
              guardian: { ref: 'self', relationship: 'MAE' },
              answers: { shirtSize: 'PP' },
            },
          ],
        },
      ],
      consents: consents(e.versions, [['k', 'self']]),
    });
    expect(kid.status).toBe(422);
    expect(kid.body.code).toBe('NOT_ELIGIBLE');
    expect(kid.body.errors[0].message).toMatch(/Bia Melo/);

    const minorBuyer = await order(
      e.slug,
      adultOrder(e, person('Leo Dias', 16, { email: 'leo@example.com' })),
    );
    expect(minorBuyer.status).toBe(400);
    expect(minorBuyer.body.errors.map((x: { code: string }) => x.code)).toContain('BUYER_MINOR');

    const outdated = await order(e.slug, {
      ...adultOrder(e),
      consents: [{ documentVersionId: uuidv7(), participantRef: 'self', grantedByRef: 'self' }],
    });
    expect(outdated.status).toBe(422);
    expect(outdated.body.errors.map((x: { code: string }) => x.code)).toContain('DOCUMENT_OUTDATED');

    const missingAnswer = await order(e.slug, {
      ...adultOrder(e),
      items: [
        { divisionId: e.tenK.id, participants: [{ ref: 'self', answers: { shirtSize: 'ZZ', foo: 1 } }] },
      ],
    });
    expect(missingAnswer.status).toBe(400);
    expect(missingAnswer.body.errors.map((x: { code: string }) => x.code).sort()).toEqual([
      'FIELD_UNKNOWN',
      'INVALID',
    ]);
  });

  it('não duplica inscrição; documento existente não sobrescreve o cadastro e marca divergência', async () => {
    const e = await publishRace();
    const buyer = person('Carla Nunes', 33, { email: 'carla@example.com' });
    expect((await order(e.slug, adultOrder(e, buyer))).status).toBe(201);
    const again = await order(e.slug, adultOrder(e, buyer));
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('DUPLICATE_REGISTRATION');

    // Mesmo CPF, outro e-mail, outra divisão: vincula ao cadastro existente sem alterá-lo.
    const other = await order(e.slug, {
      buyer: { ...buyer, email: 'outra@example.com' },
      items: [{ divisionId: e.fiveK.id, participants: [{ ref: 'self', answers: { shirtSize: 'G' } }] }],
      consents: consents(e.versions, [['self', 'self']]),
    });
    expect(other.status, JSON.stringify(other.body)).toBe(201);
    expect(other.body.data.items[0].flags).toEqual(['DATA_DIVERGENCE']);
    const people = await asOrg((tx) => tx.participant.findMany({ where: { fullName: 'Carla Nunes' } }));
    expect(people).toHaveLength(1);
    expect(people[0]!.email).toBe('carla@example.com');
    const holder = await asOrg((tx) =>
      tx.registrationHolder.findFirstOrThrow({
        where: { registration: { code: other.body.data.items[0].registrationCode } },
      }),
    );
    expect(holder.submittedData).toMatchObject({ email: 'outra@example.com' });
  });

  it('sem vaga: 409 e nenhuma reserva parcial; a expiração devolve a vaga', async () => {
    const e = await publishRace({ tenKQuantity: 1 });
    const first = await order(
      e.slug,
      adultOrder(e, person('Júlia Reis', 28, { email: 'julia@example.com' })),
    );
    expect(first.status).toBe(201);
    const second = await order(e.slug, {
      buyer: person('Bruno Reis', 29, { email: 'bruno@example.com' }),
      items: [
        { divisionId: e.fiveK.id, participants: [{ ref: 'self', answers: { shirtSize: 'M' } }] },
        {
          divisionId: e.tenK.id,
          participants: [{ ref: 'p2', person: person('Caio Reis', 31), answers: { shirtSize: 'G' } }],
        },
      ],
      consents: consents(e.versions, [
        ['self', 'self'],
        ['p2', 'p2'],
      ]),
    });
    expect(second.status).toBe(409);
    expect(second.body.code).toBe('SOLD_OUT');
    const inv = await inventory(e.id);
    expect(inv.find((r) => r.scope === 'EVENT')!.reserved).toBe(1);
    expect(inv.find((r) => r.scope === 'DIVISION' && r.scopeId === e.fiveK.id)!.reserved).toBe(0);
    expect(await asOrg((tx) => tx.participant.count({ where: { fullName: 'Bruno Reis' } }))).toBe(0);

    // Expira o primeiro pedido: a vaga volta e a inscrição fica EXPIRED.
    await asOrg((tx) =>
      tx.order.update({
        where: { id: first.body.data.orderId },
        data: { expiresAt: new Date(Date.now() - 1000) },
      }),
    );
    const expiredRows = await prisma.$queryRaw<{ n: number }[]>`SELECT crm_expire_orders(50) AS n`;
    expect(expiredRows[0]!.n).toBeGreaterThanOrEqual(1);
    const expired = await visitor.get(`/public/orders/${first.body.data.publicToken}`);
    expect(expired.body.data.status).toBe('EXPIRED');
    expect(expired.body.data.items[0].status).toBe('EXPIRED');
    const after = await inventory(e.id);
    expect(after.every((r) => r.reserved === 0)).toBe(true);
    const third = await order(e.slug, adultOrder(e, person('Davi Reis', 35, { email: 'davi@example.com' })));
    expect(third.status).toBe(201);
  });

  it('pedidos simultâneos não vendem acima da capacidade', async () => {
    const e = await publishRace({ tenKQuantity: 5 });
    const attempts = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        order(e.slug, adultOrder(e, person(`Pessoa ${i} Teste`, 30, { email: `p${i}@example.com` }))),
      ),
    );
    const statuses = attempts.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(5);
    expect(statuses.filter((s) => s !== 201).every((s) => s === 409)).toBe(true);
    const inv = await inventory(e.id);
    expect(inv.find((r) => r.scope === 'DIVISION' && r.scopeId === e.tenK.id)!.reserved).toBe(5);
    const codes = attempts.filter((r) => r.status === 201).map((r) => r.body.data.items[0].registrationCode);
    expect(new Set(codes).size).toBe(5);
  });
  // S5-10: 2.000 tentativas simultâneas para 100 vagas → exatamente 100 reservas. Pesado para o CI de cada push;
  // roda com ORDER_LOAD_TEST=1 (ver docs/08-QUALITY). O caso de 30/5 acima cobre a mesma regra sempre.
  it.runIf(process.env.ORDER_LOAD_TEST === '1')(
    'carga: 2.000 tentativas simultâneas para 100 vagas',
    async () => {
      const e = await publishRace({ tenKQuantity: 100 });
      const started = Date.now();
      // Cliente como o da web: 503 com Retry-After repete com a MESMA chave (e o mesmo IP) até ter resposta final.
      const attempt = async (i: number) => {
        const key = uuidv7();
        // Um IP por pessoa (o limite de 10 pedidos/min por IP não é o que se mede aqui).
        const ip = `10.77.${Math.floor(i / 250)}.${(i % 250) + 1}`;
        const body = adultOrder(e, person(`Carga ${i} Teste`, 30, { email: `carga${i}@example.com` }));
        for (let tries = 1; ; tries++) {
          const res = await order(e.slug, body, key, ip);
          if (res.status !== 503 || tries >= 9) return { res, tries };
          expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
          await new Promise((r) =>
            setTimeout(r, Number(res.headers['retry-after']) * 1000 * (1 + Math.random())),
          );
        }
      };
      const results = await Promise.all(Array.from({ length: 2000 }, (_, i) => attempt(i)));
      const attempts = results.map((r) => r.res);
      const elapsed = Date.now() - started;
      const statuses = attempts.map((r) => r.status);
      const created = statuses.filter((s) => s === 201).length;
      const others = [...new Set(statuses.filter((s) => s !== 201 && s !== 409))];
      const retried = results.filter((r) => r.tries > 1).length;
      console.info(
        `carga: ${created} criados, ${statuses.length - created} recusados em ${elapsed} ms; ` +
          `${retried} repetiram após 503 (máx. ${Math.max(...results.map((r) => r.tries))} tentativas); outros status: ${others.join(',') || 'nenhum'}`,
      );
      expect(created).toBe(100);
      expect(others).toEqual([]);
      const inv = await inventory(e.id);
      expect(inv.find((r) => r.scope === 'DIVISION' && r.scopeId === e.tenK.id)!.reserved).toBe(100);
      expect(inv.find((r) => r.scope === 'EVENT')!.reserved).toBe(100);
      const codes = attempts
        .filter((r) => r.status === 201)
        .map((r) => r.body.data.items[0].registrationCode);
      expect(new Set(codes).size).toBe(100);
    },
    300_000,
  );

  it('equipe: capitão, comissão técnica, menores com responsável e complemento até o prazo', async () => {
    const res = await org.owner.browser.post(base, {
      name: 'Copa Sub-17',
      timezone: 'America/Sao_Paulo',
      startsAt: '2027-05-16T10:00:00.000Z',
      venue: { name: 'Ginásio Municipal', city: 'Curitiba', state: 'PR' },
      registrationOpensAt: new Date(Date.now() - DAY).toISOString(),
      registrationClosesAt: '2027-05-10T23:00:00.000Z',
      slug: slugOf(),
      sportSlug: 'futsal',
      templateKey: 'futsal-sub17',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const event = res.body.data as { id: string; slug: string };
    const [division] = (await org.owner.browser.get(`${base}/${event.id}/divisions`)).body.data as {
      id: string;
    }[];
    await org.owner.browser.post(`${base}/${event.id}/divisions/${division!.id}/batches`, {
      name: 'Único',
      price: brl(30000),
    });
    for (const [kind, title] of [
      ['REGULATION', 'Regulamento'],
      ['LIABILITY_WAIVER', 'Termo de responsabilidade'],
      ['PRIVACY_POLICY', 'Aviso de privacidade'],
    ] as const) {
      await org.owner.browser.post(`${base}/${event.id}/documents`, {
        kind,
        title,
        bodyMarkdown: `# ${title}\n\nTexto ${title}.`,
      });
    }
    const version = ((await org.owner.browser.get(`${base}/${event.id}`)).body.data as { version: number })
      .version;
    expect(
      (
        await org.owner.browser.send('POST', `${base}/${event.id}/publish`, undefined, {
          'If-Match': `"${version}"`,
        })
      ).status,
    ).toBe(200);
    const versions = (
      (await visitor.get(`/public/events/${event.slug}`)).body.data.documents as { versionId: string }[]
    ).map((d) => d.versionId);

    const boy = (i: number) => ({
      ref: `a${i}`,
      person: person(`Atleta ${i} Silva`, 15, { sportSex: 'M' }),
      guardian: { ref: 'self', relationship: 'TUTOR' },
      role: i === 0 ? 'CAPTAIN' : 'ATHLETE',
      answers: { position: i === 0 ? 'Goleiro' : 'Ala' },
    });
    const coach = person('Técnico Lopes', 45, { sportSex: 'M', email: 'tecnico@example.com' });
    const teamOrder = (n: number) => ({
      buyer: coach,
      items: [
        {
          divisionId: division!.id,
          teamName: 'Leões',
          participants: [
            ...Array.from({ length: n }, (_, i) => boy(i)),
            { ref: 'self', role: 'STAFF', staffRole: 'TECNICO' },
          ],
        },
      ],
      consents: consents(versions, [
        ...Array.from({ length: n }, (_, i): [string, string] => [`a${i}`, 'self']),
        ['self', 'self'],
      ]),
    });

    const small = await order(event.slug, teamOrder(7));
    expect(small.status).toBe(400);
    expect(small.body.errors.map((x: { code: string }) => x.code)).toContain('TEAM_SIZE');

    const teamBody = teamOrder(8);
    const ok = await order(event.slug, teamBody);
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    expect(ok.body.data.items).toHaveLength(1);
    expect(ok.body.data.items[0]).toMatchObject({
      teamName: 'Leões',
      participant: 'Atleta S.',
      total: brl(30000),
    });
    const code = ok.body.data.items[0].registrationCode as string;
    const holders = await asOrg((tx) =>
      tx.registrationHolder.findMany({ where: { registration: { code } } }),
    );
    expect(holders.map((h) => h.role).sort()).toEqual([...Array(7).fill('ATHLETE'), 'CAPTAIN', 'STAFF']);
    expect(holders.find((h) => h.role === 'STAFF')!.staffRole).toBe('TECNICO');
    // A equipe ocupa uma vaga.
    const inv = await inventory(event.id);
    expect(inv.find((r) => r.scope === 'DIVISION')!.reserved).toBe(1);

    // Complemento: atleta novo entra; maior de 17 não; capitão novo não.
    const members = `/public/orders/${ok.body.data.publicToken}/registrations/${code}/members`;
    const add = (participants: object[], refs: string[]) =>
      visitor.send(
        'POST',
        members,
        {
          participants,
          consents: consents(
            versions,
            refs.map((r): [string, string] => [r, 'self']),
          ),
        },
        {
          'X-Forwarded-For': nextIp(),
        },
      );
    const added = await add([{ ...boy(20), role: 'ATHLETE' }], ['a20']);
    expect(added.status, JSON.stringify(added.body)).toBe(200);
    expect(await asOrg((tx) => tx.registrationHolder.count({ where: { registration: { code } } }))).toBe(10);
    const tooOld = await add(
      [{ ref: 'o1', person: person('Velho Costa', 19, { sportSex: 'M' }), answers: { position: 'Pivô' } }],
      ['o1'],
    );
    expect(tooOld.status).toBe(422);
    expect(tooOld.body.code).toBe('NOT_ELIGIBLE');
    const captain = await add([{ ...boy(21), role: 'CAPTAIN' }], ['a21']);
    expect(captain.status).toBe(400);
    // O mesmo atleta não entra duas vezes.
    const existing = (teamBody.items[0]!.participants[1] as { person: object }).person;
    const twice = await add(
      [
        {
          ref: 'x',
          person: existing,
          guardian: { ref: 'self', relationship: 'TUTOR' },
          answers: { position: 'Ala' },
        },
      ],
      ['x'],
    );
    expect(twice.status).toBe(409);
  });
  it('painel: lista por projeção, busca por CPF inteiro e exportação auditada', async () => {
    const e = await publishRace();
    const buyer = person('Helena Prado', 36, { email: 'helena@example.com' });
    const created = await order(e.slug, adultOrder(e, buyer));
    expect(created.status).toBe(201);
    const url = `${base}/${e.id}/registrations`;

    const full = await org.owner.browser.get(url);
    expect(full.status, JSON.stringify(full.body)).toBe(200);
    const item = (
      full.body.data as {
        code: string;
        holders: Record<string, unknown>[];
        answers?: Record<string, unknown>;
      }[]
    ).find((r) => r.code === created.body.data.items[0].registrationCode)!;
    expect(item).toMatchObject({
      status: 'PENDING',
      division: { name: '10 km' },
      order: { total: brl(10000), status: 'OPEN' },
    });
    const digits = buyer.document.number as string;
    expect(item.holders[0]).toMatchObject({
      name: 'Helena Prado',
      age: 36,
      email: 'helena@example.com',
      document: `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`,
    });
    expect(item.answers).toEqual({ shirtSize: 'M' });

    // Credenciamento: só nome, idade e documento mascarado; sem contato, nascimento, respostas ou valores.
    const desk = await addMember(app, org, 'checkin');
    const masked = await desk.browser.get(`${url}?q=${digits}`);
    expect(masked.status).toBe(200);
    expect(masked.body.data).toHaveLength(1);
    const h = masked.body.data[0].holders[0];
    expect(h.document).toBe(`***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`);
    expect(h).not.toHaveProperty('email');
    expect(h).not.toHaveProperty('birthDate');
    expect(masked.body.data[0]).not.toHaveProperty('answers');
    expect(masked.body.data[0]).not.toHaveProperty('order');
    // CPF parcial não busca nada.
    expect((await desk.browser.get(`${url}?q=${digits.slice(0, 10)}`)).body.data).toEqual([]);
    expect((await desk.browser.post(`${url}/export`, { columns: ['code'] })).status).toBe(403);

    // Exportação: colunas conforme projeções; CSV seguro contra fórmulas; auditoria com linhas.
    const manager = await addMember(app, org, 'event_manager');
    const managerCsv = await manager.browser.post(`${url}/export`, {
      columns: ['code', 'email'],
      status: ['PENDING'],
    });
    expect(managerCsv.status).toBe(200);
    const csv = await org.owner.browser.post(`${url}/export`, {
      columns: ['code', 'fullName', 'email', 'document', 'answers'],
      status: ['PENDING'],
    });
    expect(csv.status, csv.text).toBe(200);
    expect(csv.headers['content-type']).toMatch(/^text\/csv/);
    expect(csv.headers['content-disposition']).toContain(`inscritos-${e.slug}.csv`);
    const lines = (csv.text as string)
      .replace(/^\uFEFF/, '')
      .trim()
      .split('\r\n');
    expect(lines[0]).toBe('Inscrição;Nome;E-mail;Documento;Respostas');
    expect(lines[1]).toContain('helena@example.com');
    expect(lines[1]).toContain('shirtSize=M');
    const audit = await asOrg((tx) =>
      tx.auditLog.findFirstOrThrow({
        where: { action: 'participants.export', entityId: e.id },
        orderBy: { createdAt: 'desc' },
      }),
    );
    expect(audit.metadata).toMatchObject({
      rowCount: 1,
      columns: ['code', 'fullName', 'email', 'document', 'answers'],
    });
  });
});
