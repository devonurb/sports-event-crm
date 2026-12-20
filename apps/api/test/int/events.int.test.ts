import type { NestExpressApplication } from '@nestjs/platform-express';
import { uuidv7 } from '@crm/shared-types';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { TenantDb } from '../../src/database/tenant-db';
import { createTestApp } from '../support/create-test-app';
import { addMember, createOrganization, type TestOrganization } from '../support/team';

const slugOf = () => `evento-${uuidv7().replace(/-/g, '').slice(-10)}`;

const eventBody = (overrides: Record<string, unknown> = {}) => ({
  name: 'Corrida da Cidade',
  timezone: 'America/Sao_Paulo',
  startsAt: '2027-05-16T10:00:00.000Z',
  venue: { name: 'Parque Central', city: 'Curitiba', state: 'PR' },
  registrationOpensAt: '2027-01-10T12:00:00.000Z',
  registrationClosesAt: '2027-05-10T23:00:00.000Z',
  slug: slugOf(),
  sportSlug: 'road-running',
  ...overrides,
});

describe('Eventos e estrutura esportiva (S3)', () => {
  let app: NestExpressApplication;
  let redis: Redis;
  let org: TestOrganization;
  let base: string;

  beforeAll(async () => {
    app = await createTestApp();
    redis = new Redis(process.env.REDIS_URL!);
    org = await createOrganization(app);
    base = `/orgs/${org.slug}/events`;
  });

  afterAll(async () => {
    await app.close();
    redis.disconnect();
  });

  beforeEach(async () => {
    const keys = await redis.keys('crm:rl:*');
    if (keys.length) await redis.del(...keys);
  });

  const createFromTemplate = async () => {
    const res = await org.owner.browser.post(base, eventBody({ templateKey: 'corrida-5k-10k' }));
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    return res.body.data as { id: string; version: number; slug: string };
  };

  it('catálogo lista modalidades e modelos', async () => {
    const res = await org.owner.browser.get('/catalog/sports');
    expect(res.status).toBe(200);
    const running = res.body.data.find((s: { slug: string }) => s.slug === 'road-running');
    expect(running.templates[0]).toMatchObject({ key: 'corrida-5k-10k', version: 1 });
  });

  it('cria a corrida 5/10 km pelo modelo, sem problemas de estrutura, e cada perfil cai em uma faixa', async () => {
    const event = await createFromTemplate();
    const divisions = await org.owner.browser.get(`${base}/${event.id}/divisions`);
    expect(divisions.body.data.map((d: { name: string }) => d.name)).toEqual(['5 km', '10 km']);
    const tenK = divisions.body.data[1];
    expect(tenK.categories.length).toBeGreaterThan(20);

    const check = await org.owner.browser.get(`${base}/${event.id}/structure/check`);
    expect(check.status).toBe(200);
    expect(check.body.data.blocking).toBe(false);
    for (const d of check.body.data.divisions) expect(d.issues).toEqual([]);

    const fields = await org.owner.browser.get(`${base}/${event.id}/form-fields`);
    expect(fields.body.data.map((f: { key: string }) => f.key)).toEqual(['shirtSize', 'team']);

    for (const [birthDate, sportSex] of [
      ['1990-05-16', 'M'],
      ['1990-05-17', 'F'],
      ['2010-01-01', 'F'],
      ['1940-03-01', 'M'],
    ] as const) {
      const res = await org.owner.browser.post(`${base}/${event.id}/structure/test-profile`, {
        birthDate,
        sportSex,
      });
      expect(res.status, JSON.stringify(res.body)).toBe(200);
      const ten = res.body.data.find((d: { name: string }) => d.name === '10 km');
      expect(ten.eligible).toBe(true);
      const bands = ten.categories.filter(
        (c: { group: string; eligible: boolean }) => c.group === 'faixa' && c.eligible,
      );
      expect(bands, `${birthDate} ${sportSex}`).toHaveLength(1);
      const general = ten.categories.filter(
        (c: { group: string; eligible: boolean }) => c.group === 'geral' && c.eligible,
      );
      expect(general).toHaveLength(1);
    }

    const young = await org.owner.browser.post(`${base}/${event.id}/structure/test-profile`, {
      birthDate: '2015-01-01',
      sportSex: 'M',
    });
    const fiveK = young.body.data.find((d: { name: string }) => d.name === '5 km');
    expect(fiveK.eligible).toBe(false);
    expect(fiveK.reasons[0].message).toMatch(/sua idade: 12/);
  });

  it('recusa slug repetido, modelo de outra modalidade e datas inconsistentes', async () => {
    const event = await createFromTemplate();
    const dup = await org.owner.browser.post(base, eventBody({ slug: event.slug }));
    expect(dup.status).toBe(422);
    expect(dup.body.errors[0]).toMatchObject({ path: 'slug', code: 'SLUG_TAKEN' });

    const mismatch = await org.owner.browser.post(
      base,
      eventBody({ sportSlug: 'jiu-jitsu', templateKey: 'corrida-5k-10k' }),
    );
    expect(mismatch.body.errors[0].code).toBe('TEMPLATE_SPORT_MISMATCH');

    const dates = await org.owner.browser.post(
      base,
      eventBody({ registrationClosesAt: '2027-06-01T00:00:00.000Z' }),
    );
    expect(dates.status).toBe(400);
  });

  it('edição do evento exige If-Match e confere a versão', async () => {
    const event = await createFromTemplate();
    const url = `${base}/${event.id}`;
    expect((await org.owner.browser.patch(url, { name: 'Novo nome' })).status).toBe(428);
    expect((await org.owner.browser.patch(url, { name: 'Novo nome' }, { 'If-Match': '"99"' })).status).toBe(
      412,
    );
    const ok = await org.owner.browser.patch(
      url,
      { name: 'Novo nome' },
      { 'If-Match': `"${event.version}"` },
    );
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);
    expect(ok.body.data.name).toBe('Novo nome');
    expect(ok.headers.etag).toBe(`"${event.version + 1}"`);
  });

  it('recusa regra com campo de saúde e sobreposição de categorias', async () => {
    const event = await org.owner.browser.post(base, eventBody());
    const eventId = event.body.data.id;
    const health = await org.owner.browser.post(`${base}/${eventId}/form-fields`, {
      key: 'bloodType',
      type: 'SELECT',
      label: 'Tipo sanguíneo',
      dataClass: 'HEALTH',
      purpose: 'Atendimento médico na prova',
      options: ['A+', 'O+'],
    });
    expect(health.status, JSON.stringify(health.body)).toBe(201);

    const usable = await org.owner.browser.post(`${base}/${eventId}/form-fields`, {
      key: 'allergy',
      type: 'BOOLEAN',
      label: 'Alergia',
      dataClass: 'HEALTH',
      usableInRules: true,
      purpose: 'Atendimento médico',
    });
    expect(usable.status).toBe(400);

    const refused = await org.owner.browser.post(`${base}/${eventId}/divisions`, {
      name: '5 km',
      eligibility: { fact: 'field.bloodType', op: 'eq', value: 'O+' },
    });
    expect(refused.status).toBe(422);
    expect(refused.body.errors.map((e: { code: string }) => e.code)).toContain('HEALTH_FIELD');

    const division = await org.owner.browser.post(`${base}/${eventId}/divisions`, { name: '5 km' });
    expect(division.status, JSON.stringify(division.body)).toBe(201);
    const catUrl = `${base}/${eventId}/divisions/${division.body.data.id}/categories`;
    const a = await org.owner.browser.post(catUrl, {
      kind: 'CLASSIFICATION',
      group: 'faixa',
      name: '20-30',
      eligibility: { fact: 'age', op: 'between', value: [20, 30] },
    });
    expect(a.status, JSON.stringify(a.body)).toBe(201);
    const overlap = await org.owner.browser.post(catUrl, {
      kind: 'CLASSIFICATION',
      group: 'faixa',
      name: '30-40',
      eligibility: { fact: 'age', op: 'between', value: [30, 40] },
    });
    expect(overlap.status).toBe(422);
    expect(overlap.body.errors[0].code).toBe('OVERLAP');

    const preview = await org.owner.browser.post(`${catUrl}/generate`, {
      generator: { type: 'ageBands', group: 'master', from: 30, to: 49, step: 5, sexes: ['M'] },
    });
    expect(preview.status, JSON.stringify(preview.body)).toBe(200);
    expect(preview.body.data.committed).toBe(false);
    expect(preview.body.data.categories.map((c: { name: string }) => c.name)).toEqual([
      'M 30-34',
      'M 35-39',
      'M 40-44',
      'M 45-49',
    ]);
  });

  it('categoria editada depois de uma inscrição ganha a versão 2; a inscrição fica na 1', async () => {
    const event = await createFromTemplate();
    const divisions = (await org.owner.browser.get(`${base}/${event.id}/divisions`)).body.data;
    const division = divisions[0];
    const category = division.categories.find((c: { name: string }) => c.name === 'Geral Feminino');
    expect(category, JSON.stringify(division.categories.map((c: { name: string }) => c.name))).toBeDefined();
    const db = app.get(TenantDb);
    const registrationId = uuidv7();
    await db.run({ organizationId: org.id, userId: null }, async (tx) => {
      await tx.registration.create({
        data: {
          id: registrationId,
          organizationId: org.id,
          eventId: event.id,
          divisionId: division.id,
          divisionVersionId: division.currentVersion.id,
          code: 'TESTE1',
          checkinToken: uuidv7(),
          factsSnapshot: { age: 30, sportSex: 'F' },
        },
      });
      await tx.registrationCategory.create({
        data: {
          id: uuidv7(),
          organizationId: org.id,
          registrationId,
          categoryVersionId: category.currentVersion.id,
          classificationGroup: 'geral',
          assignedBy: 'SYSTEM',
        },
      });
    });

    const url = `${base}/${event.id}/divisions/${division.id}/categories/${category.id}`;
    const edited = await org.owner.browser.patch(
      url,
      { capacity: 300 },
      { 'If-Match': `"${category.version}"` },
    );
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body.data.currentVersion.version).toBe(2);
    expect(edited.body.data.currentVersion.capacity).toBe(300);

    const groupChange = await org.owner.browser.patch(
      url,
      { group: 'outro' },
      { 'If-Match': `"${edited.body.data.version}"` },
    );
    expect(groupChange.body.errors?.[0]?.code).toBe('CATEGORY_IN_USE');

    const link = await db.run({ organizationId: org.id, userId: null }, (tx) =>
      tx.registrationCategory.findFirstOrThrow({
        where: { registrationId },
        include: { categoryVersion: true },
      }),
    );
    expect(link.categoryVersion.version).toBe(1);
    expect(link.categoryVersion.capacity).toBeNull();

    // O banco também protege a versão usada.
    await expect(
      db.run({ organizationId: org.id, userId: null }, (tx) =>
        tx.categoryVersion.update({ where: { id: category.currentVersion.id }, data: { capacity: 1 } }),
      ),
    ).rejects.toThrow();

    // A divisão também: mudar a regra cria a versão 2.
    const divUrl = `${base}/${event.id}/divisions/${division.id}`;
    const divEdited = await org.owner.browser.patch(
      divUrl,
      { eligibility: { fact: 'age', op: 'gte', value: 15 } },
      { 'If-Match': `"${division.version}"` },
    );
    expect(divEdited.status, JSON.stringify(divEdited.body)).toBe(200);
    expect(divEdited.body.data.currentVersion.version).toBe(2);

    const archive = await org.owner.browser.delete(divUrl, {
      'If-Match': `"${divEdited.body.data.version}"`,
    });
    expect(archive.body.errors[0].code).toBe('DIVISION_IN_USE');
  });

  it('campo usado em regra não pode ser arquivado nem virar saúde', async () => {
    const res = await org.owner.browser.post(
      base,
      eventBody({ sportSlug: 'jiu-jitsu', templateKey: 'jiu-jitsu-adulto' }),
    );
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const eventId = res.body.data.id;
    const fields = (await org.owner.browser.get(`${base}/${eventId}/form-fields`)).body.data;
    const weight = fields.find((f: { key: string }) => f.key === 'weightKg');
    const url = `${base}/${eventId}/form-fields/${weight.id}`;

    const archive = await org.owner.browser.delete(url, { 'If-Match': `"${weight.version}"` });
    expect(archive.body.errors[0].code).toBe('FIELD_IN_USE');

    const toHealth = await org.owner.browser.patch(
      url,
      { dataClass: 'HEALTH' },
      { 'If-Match': `"${weight.version}"` },
    );
    expect(toHealth.status).toBe(422);
    expect(toHealth.body.errors[0].code).toBe('HEALTH_FIELD');

    const notUsable = await org.owner.browser.patch(
      url,
      { usableInRules: false },
      { 'If-Match': `"${weight.version}"` },
    );
    expect(notUsable.status).toBe(422);
    expect(notUsable.body.errors.map((e: { code: string }) => e.code)).toContain('FIELD_NOT_USABLE');

    const profile = await org.owner.browser.post(`${base}/${eventId}/structure/test-profile`, {
      birthDate: '2000-03-01',
      sportSex: 'M',
      fields: { belt: 'azul', weightKg: 75 },
    });
    expect(profile.status, JSON.stringify(profile.body)).toBe(200);
    const blue = profile.body.data.find(
      (d: { name: string; eligible: boolean }) =>
        d.eligible && /azul/i.test(d.name) && /mascul/i.test(d.name) && !/absoluto/i.test(d.name),
    );
    expect(
      blue,
      JSON.stringify(profile.body.data.map((d: { name: string; eligible: boolean }) => [d.name, d.eligible])),
    ).toBeDefined();
    const weights = blue.categories.filter(
      (c: { eligible: boolean; kind: string }) => c.kind === 'ENTRY' && c.eligible,
    );
    expect(weights.map((c: { name: string }) => c.name)).toEqual(['Leve']);
  });

  it('escopo por evento: quem só vê um evento não acha os outros', async () => {
    const mine = await createFromTemplate();
    const other = await createFromTemplate();
    const manager = await addMember(app, org, 'event_manager', { allEvents: false, eventIds: [mine.id] });
    const list = await manager.browser.get(base);
    expect(list.body.data.map((e: { id: string }) => e.id)).toEqual([mine.id]);
    expect((await manager.browser.get(`${base}/${other.id}`)).status).toBe(404);
    expect((await manager.browser.get(`${base}/${other.id}/divisions`)).status).toBe(404);
    expect((await manager.browser.get(`${base}/${mine.id}/divisions`)).status).toBe(200);
    expect((await manager.browser.post(base, eventBody())).status).toBe(403);

    const otherOrg = await createOrganization(app);
    const cross = await otherOrg.owner.browser.get(`/orgs/${otherOrg.slug}/events/${mine.id}`);
    expect(cross.status).toBe(404);
  });
});
