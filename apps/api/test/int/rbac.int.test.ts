import { Controller, Get, Param, Post } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DEFAULT_ROLES, DPA_VERSION, uuidv7, type DefaultRoleKey } from '@crm/shared-types';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { CurrentActor, RequirePermission } from '../../src/common/access/access.decorators';
import type { ActorContext } from '../../src/common/access/actor';
import { listOrganizationRoutes } from '../../src/common/access/route-coverage';
import { PrismaService } from '../../src/database/prisma.service';
import { TenantDb } from '../../src/database/tenant-db';
import { createTestApp } from '../support/create-test-app';
import { createEvent, createSport } from '../support/factories';
import {
  addMember,
  createOrganization,
  invitationToken,
  randomCnpj,
  signedInUser,
  type TestOrganization,
} from '../support/team';

/** Rotas só para teste: escopo de evento pelo parâmetro e permissão liberada com a organização suspensa. */
@Controller('orgs/:orgSlug/_test')
class ProbeController {
  @RequirePermission('events.read', { event: 'fromParam' })
  @Get('events/:eventId')
  event(@Param('eventId') eventId: string, @CurrentActor() actor: ActorContext) {
    return { eventId, membershipId: actor.membershipId };
  }

  @RequirePermission('finance.export')
  @Post('finance-export')
  financeExport() {
    return { exported: true };
  }
}

const PROBE_PREFIX = '/orgs/:orgSlug/_test';

describe('Organizações e RBAC (S2)', () => {
  let app: NestExpressApplication;
  let redis: Redis;
  let org: TestOrganization;

  beforeAll(async () => {
    app = await createTestApp({ controllers: [ProbeController] });
    redis = new Redis(process.env.REDIS_URL!);
    org = await createOrganization(app);
  });

  afterAll(async () => {
    await app.close();
    redis.disconnect();
  });

  beforeEach(async () => {
    const keys = await redis.keys('crm:rl:*');
    if (keys.length) await redis.del(...keys);
  });

  const realRoutes = () => listOrganizationRoutes(app).filter((r) => !r.path.startsWith(PROBE_PREFIX));
  const fill = (path: string, slug: string) =>
    path.replace(':orgSlug', slug).replace(/:[A-Za-z]+/g, () => uuidv7());

  it('toda rota de organização fica sob /orgs/:orgSlug (o guard acha a organização pelo slug)', () => {
    const routes = realRoutes();
    expect(routes.length).toBeGreaterThan(10);
    expect(routes.filter((r) => !r.path.startsWith('/orgs/:orgSlug')).map((r) => r.path)).toEqual([]);
  });

  describe('cadastro da organização', () => {
    it('cria papéis padrão, Proprietário com todas as permissões, documento cifrado e DPA registrado', async () => {
      const me = await org.owner.browser.get(`/orgs/${org.slug}/me`);
      expect(me.status).toBe(200);
      expect(me.body.data.role.key).toBe('owner');
      expect(me.body.data.permissions).toHaveLength(DEFAULT_ROLES[0]!.permissions.length);
      expect(Object.keys(org.roles).sort()).toEqual(DEFAULT_ROLES.map((r) => r.key).sort());

      const got = await org.owner.browser.get(`/orgs/${org.slug}`);
      expect(got.body.data.documentMasked).toMatch(/^\*\*\.\d{3}\.\d{3}\/\*\*\*\*-\*\*$/);
      expect(got.body.data.dpaVersion).toBe(DPA_VERSION);
      expect(got.headers.etag).toBe(`"${got.body.data.version}"`);

      const row = await app
        .get(TenantDb)
        .run({ organizationId: org.id, userId: null }, (tx) =>
          tx.organization.findUniqueOrThrow({ where: { id: org.id } }),
        );
      expect(row.dataKeyCiphertext).not.toBeNull();
      expect(Buffer.from(row.documentEnc).toString('latin1')).not.toMatch(/\d{14}/);

      const account = await org.owner.browser.get('/account');
      expect(account.body.data.organizations).toContainEqual({
        slug: org.slug,
        name: org.slug,
        role: 'owner',
        roleName: 'Proprietário',
      });
    });

    it('recusa slug e documento já usados e documento inválido', async () => {
      const user = org.owner;
      const document = randomCnpj();
      const body = (slug: string, doc = document) => ({
        type: 'COMPANY',
        legalName: 'Equipe X Ltda',
        tradeName: 'Equipe X',
        document: doc,
        slug,
        contactEmail: 'x@example.com',
        acceptDpa: true,
        dpaVersion: DPA_VERSION,
      });
      const taken = await user.browser.post('/orgs', body(org.slug));
      expect(taken.status, JSON.stringify(taken.body)).toBe(422);
      expect(taken.body.errors[0]).toMatchObject({ path: 'slug', code: 'SLUG_TAKEN' });

      const slug = `org-${uuidv7().slice(-12)}`;
      expect((await user.browser.post('/orgs', body(slug))).status).toBe(201);
      const dup = await user.browser.post('/orgs', body(`${slug}-b`));
      expect(dup.status).toBe(422);
      expect(dup.body.errors[0]).toMatchObject({ path: 'document', code: 'ORGANIZATION_EXISTS' });

      const invalid = await user.browser.post('/orgs', body(`${slug}-c`, '11222333000182'));
      expect(invalid.status).toBe(400);
      expect(invalid.body.errors[0].path).toBe('document');

      const noDpa = await user.browser.post('/orgs', {
        ...body(`${slug}-d`, randomCnpj()),
        acceptDpa: false,
      });
      expect(noDpa.status).toBe(400);
    });
  });

  describe('convites', () => {
    it('só o e-mail convidado aceita, uma vez; convite expirado não vale', async () => {
      const invitee = await signedInUser(app);
      const intruder = await signedInUser(app);
      const res = await org.owner.browser.post(`/orgs/${org.slug}/members/invitations`, {
        email: invitee.email,
        roleId: org.roles.support,
      });
      expect(res.status).toBe(201);
      expect(res.body.data).toMatchObject({ status: 'INVITED', email: invitee.email, user: null });
      const token = await invitationToken(app, invitee.email);
      expect(token.startsWith(`${org.id}.`)).toBe(true);

      const wrong = await intruder.browser.post('/account/invitations/accept', { token });
      expect(wrong.status).toBe(422);
      expect(wrong.body.code).toBe('TOKEN_INVALID');

      expect((await invitee.browser.post('/account/invitations/accept', { token })).status).toBe(200);
      const again = await invitee.browser.post('/account/invitations/accept', { token });
      expect(again.body.code).toBe('TOKEN_INVALID');
      expect((await invitee.browser.get(`/orgs/${org.slug}/me`)).body.data.role.key).toBe('support');

      // Convidar quem já é membro.
      const dup = await org.owner.browser.post(`/orgs/${org.slug}/members/invitations`, {
        email: invitee.email,
        roleId: org.roles.support,
      });
      expect(dup.body.errors[0].code).toBe('ALREADY_MEMBER');

      // Expirado.
      const late = await signedInUser(app);
      const inv = await org.owner.browser.post(`/orgs/${org.slug}/members/invitations`, {
        email: late.email,
        roleId: org.roles.checkin,
      });
      await app.get(TenantDb).run({ organizationId: org.id, userId: null }, (tx) =>
        tx.membership.update({
          where: { id: inv.body.data.id },
          data: { inviteExpiresAt: new Date(Date.now() - 1000) },
        }),
      );
      const expired = await late.browser.post('/account/invitations/accept', {
        token: await invitationToken(app, late.email),
      });
      expect(expired.body.code).toBe('TOKEN_INVALID');
    });
  });

  describe('matriz de papéis padrão (gerada de default-roles.ts)', () => {
    const members: Partial<Record<DefaultRoleKey, Awaited<ReturnType<typeof addMember>>>> = {};

    beforeAll(async () => {
      for (const role of DEFAULT_ROLES) {
        if (role.key === 'owner') continue;
        members[role.key] = await addMember(app, org, role.key);
      }
    });

    it('cada papel recebe 403 exatamente nas rotas cuja permissão não tem', async () => {
      const failures: string[] = [];
      for (const role of DEFAULT_ROLES) {
        const user = role.key === 'owner' ? org.owner : members[role.key]!;
        for (const route of realRoutes()) {
          const allowed =
            route.permission === null || (role.permissions as readonly string[]).includes(route.permission);
          // Corpo vazio: se a rota é permitida, a resposta é de validação/negócio (nunca 403); se não, 403.
          const res = await user.browser.send(route.method as 'GET', fill(route.path, org.slug), {});
          const forbidden = res.status === 403 && res.body.code === 'FORBIDDEN';
          if (allowed === forbidden || res.status === 401) {
            failures.push(`${role.key} ${route.method} ${route.path} → ${res.status} ${res.body.code ?? ''}`);
          }
        }
      }
      expect(failures).toEqual([]);
    });
  });

  describe('acesso entre organizações', () => {
    it('membro de outra organização recebe 404 em todas as rotas da organização', async () => {
      const other = await createOrganization(app);
      const failures: string[] = [];
      for (const route of listOrganizationRoutes(app)) {
        const res = await other.owner.browser.send(route.method as 'GET', fill(route.path, org.slug), {});
        if (res.status !== 404 || res.body.code !== 'NOT_FOUND') {
          failures.push(`${route.method} ${route.path} → ${res.status} ${res.body.code ?? ''}`);
        }
      }
      expect(failures).toEqual([]);
      // E o contrário com IDs reais: a membership de A não é encontrada pela rota de B.
      const support = await addMember(app, org, 'support');
      const res = await other.owner.browser.delete(`/orgs/${other.slug}/members/${support.membershipId}`);
      expect(res.status).toBe(404);
    });

    it('organização inexistente e slug malformado também dão 404', async () => {
      expect((await org.owner.browser.get('/orgs/nao-existe-mesmo/me')).status).toBe(404);
      expect((await org.owner.browser.get('/orgs/%27%20OR%201=1/me')).status).toBe(404);
    });
  });

  describe('regras invioláveis (RBAC §4.2)', () => {
    it('Administrador não escala: não cria papel, não atribui Proprietário nem papel com permissão que não tem', async () => {
      const admin = await addMember(app, org, 'admin');
      const base = `/orgs/${org.slug}`;

      const role = await admin.browser.post(`${base}/roles`, {
        name: 'Super',
        permissions: ['roles.manage'],
      });
      expect(role.status).toBe(403);

      const target = await signedInUser(app);
      const asOwner = await admin.browser.post(`${base}/members/invitations`, {
        email: target.email,
        roleId: org.roles.owner,
      });
      expect(asOwner.status).toBe(403);
      const asFinance = await admin.browser.post(`${base}/members/invitations`, {
        email: target.email,
        roleId: org.roles.finance,
      });
      expect(asFinance.status).toBe(403);
      expect(asFinance.body.errors[0].code).toBe('ESCALATION');

      // R4: o próprio papel.
      const self = await admin.browser.patch(`${base}/members/${admin.membershipId}`, {
        roleId: org.roles.support,
      });
      expect(self.status).toBe(422);
      expect(self.body.errors[0].code).toBe('SELF_CHANGE');

      // R2 e nota ¹: não mexe no Proprietário.
      const ownerMembership = (await org.owner.browser.get(`${base}/me`)).body.data.membershipId as string;
      expect((await admin.browser.delete(`${base}/members/${ownerMembership}`)).status).toBe(403);
      expect(
        (await admin.browser.patch(`${base}/members/${ownerMembership}`, { roleId: org.roles.support }))
          .status,
      ).toBe(403);

      // Pode o que tem: convidar Atendimento e trocar para Credenciamento.
      const ok = await admin.browser.post(`${base}/members/invitations`, {
        email: target.email,
        roleId: org.roles.support,
      });
      expect(ok.status).toBe(201);
      const changed = await admin.browser.patch(`${base}/members/${ok.body.data.id}`, {
        roleId: org.roles.checkin,
      });
      expect(changed.status).toBe(200);
      expect(changed.body.data.role.key).toBe('checkin');
    });

    it('R8: papel com permissões da organização não pode ser restrito a eventos; evento de outra organização é recusado', async () => {
      const other = await createOrganization(app);
      const sport = await createSport(app.get(PrismaService));
      const db = app.get(TenantDb);
      const mine = await db.run({ organizationId: org.id, userId: null }, (tx) =>
        createEvent(tx, org.id, sport.id),
      );
      const theirs = await db.run({ organizationId: other.id, userId: null }, (tx) =>
        createEvent(tx, other.id, sport.id),
      );
      const base = `/orgs/${org.slug}/members/invitations`;
      const email = (await signedInUser(app)).email;

      const admin = await org.owner.browser.post(base, {
        email,
        roleId: org.roles.admin,
        allEvents: false,
        eventIds: [mine.id],
      });
      expect(admin.body.errors?.[0]?.code).toBe('ROLE_NOT_EVENT_SCOPABLE');
      const foreign = await org.owner.browser.post(base, {
        email,
        roleId: org.roles.checkin,
        allEvents: false,
        eventIds: [theirs.id],
      });
      expect(foreign.body.errors?.[0]?.code).toBe('EVENT_NOT_FOUND');
      // Gerente de eventos restrito: válido, e perde events.create (nota ² do RBAC §4.1).
      const manager = await addMember(app, org, 'event_manager', { allEvents: false, eventIds: [mine.id] });
      const me = await manager.browser.get(`/orgs/${org.slug}/me`);
      expect(me.body.data.eventScope).toEqual({ all: false, eventIds: [mine.id] });
      expect(me.body.data.permissions).not.toContain('events.create');

      // Escopo de evento: o próprio evento sim; outro evento da organização e evento de outra organização, 404.
      const other2 = await db.run({ organizationId: org.id, userId: null }, (tx) =>
        createEvent(tx, org.id, sport.id),
      );
      expect((await manager.browser.get(`/orgs/${org.slug}/_test/events/${mine.id}`)).status).toBe(200);
      expect((await manager.browser.get(`/orgs/${org.slug}/_test/events/${other2.id}`)).status).toBe(404);
      expect((await manager.browser.get(`/orgs/${org.slug}/_test/events/${theirs.id}`)).status).toBe(404);
      expect((await org.owner.browser.get(`/orgs/${org.slug}/_test/events/${other2.id}`)).status).toBe(200);
    });
  });

  describe('invalidação de permissões', () => {
    it('revogar um membro derruba a próxima requisição dele; trocar papel vale na hora', async () => {
      const member = await addMember(app, org, 'support');
      const base = `/orgs/${org.slug}`;
      expect((await member.browser.get(`${base}/me`)).body.data.permissions).toContain('support.manage');

      const changed = await org.owner.browser.patch(`${base}/members/${member.membershipId}`, {
        roleId: org.roles.checkin,
      });
      expect(changed.status).toBe(200);
      const me = await member.browser.get(`${base}/me`);
      expect(me.body.data.role.key).toBe('checkin');
      expect(me.body.data.permissions).not.toContain('support.manage');

      expect((await org.owner.browser.delete(`${base}/members/${member.membershipId}`)).status).toBe(204);
      const after = await member.browser.get(`${base}/me`);
      expect(after.status).toBe(404);
      expect((await member.browser.get('/account')).body.data.organizations).toEqual([]);
    });

    it('editar papel personalizado vale para os membros na próxima requisição (R5); If-Match obrigatório', async () => {
      const base = `/orgs/${org.slug}`;
      const created = await org.owner.browser.post(`${base}/roles`, {
        name: 'Recepção',
        permissions: ['events.read', 'checkin.perform'],
      });
      expect(created.status).toBe(201);
      expect(created.body.data.eventScopable).toBe(true);
      org.roles.reception = created.body.data.id;
      const member = await addMember(app, org, 'reception');
      expect((await member.browser.get(`${base}/me`)).body.data.permissions).toEqual([
        'events.read',
        'checkin.perform',
      ]);

      const path = `${base}/roles/${created.body.data.id}`;
      expect((await org.owner.browser.patch(path, { permissions: ['events.read'] })).status).toBe(428);
      expect(
        (await org.owner.browser.patch(path, { permissions: ['events.read'] }, { 'If-Match': '"99"' }))
          .status,
      ).toBe(412);
      const edited = await org.owner.browser.patch(
        path,
        { permissions: ['events.read', 'checkin.perform', 'registrations.read'] },
        { 'If-Match': `"${created.body.data.version}"` },
      );
      expect(edited.status).toBe(200);
      expect((await member.browser.get(`${base}/me`)).body.data.permissions).toContain('registrations.read');

      const inUse = await org.owner.browser.delete(path, { 'If-Match': `"${edited.body.data.version}"` });
      expect(inUse.body.errors?.[0]?.code).toBe('ROLE_IN_USE');

      // Proprietário não é editável; papel padrão pode ser restaurado.
      const ownerEdit = await org.owner.browser.patch(
        `${base}/roles/${org.roles.owner}`,
        { name: 'Dono' },
        { 'If-Match': '"1"' },
      );
      expect(ownerEdit.body.errors?.[0]?.code).toBe('ROLE_LOCKED');
    });
  });

  describe('MFA e step-up', () => {
    it('permissão de alta sensibilidade fica inativa sem MFA; ação MFA exige verificação recente', async () => {
      const noMfa = await addMember(app, org, 'finance', { mfa: false });
      const base = `/orgs/${org.slug}`;
      const me = await noMfa.browser.get(`${base}/me`);
      expect(me.body.data.permissionsNeedingMfa).toEqual(
        expect.arrayContaining(['payouts.manage', 'refunds.approve']),
      );
      expect(me.body.data.permissions).not.toContain('payouts.manage');
      const exp = await noMfa.browser.post(`${base}/_test/finance-export`);
      expect(exp.status).toBe(403);
      expect(exp.body.code).toBe('MFA_REQUIRED');

      const finance = await addMember(app, org, 'finance');
      expect((await finance.browser.post(`${base}/_test/finance-export`)).status).toBe(201);
      await app.get(PrismaService).session.updateMany({
        where: { userId: finance.id },
        data: { mfaVerifiedAt: new Date(Date.now() - 11 * 60_000) },
      });
      const stale = await finance.browser.post(`${base}/_test/finance-export`);
      expect(stale.status).toBe(401);
      expect(stale.body.code).toBe('STEP_UP_REQUIRED');
    });
  });

  describe('organização suspensa (RBAC §8.1)', () => {
    it('escrita → 423; exportação financeira e /me continuam', async () => {
      const suspended = await createOrganization(app);
      await app
        .get(TenantDb)
        .run({ organizationId: suspended.id, userId: null }, (tx) =>
          tx.organization.update({ where: { id: suspended.id }, data: { status: 'SUSPENDED' } }),
        );
      const base = `/orgs/${suspended.slug}`;
      const patch = await suspended.owner.browser.patch(base, { tradeName: 'Novo' }, { 'If-Match': '"1"' });
      expect(patch.status).toBe(423);
      expect((await suspended.owner.browser.get(`${base}/members`)).status).toBe(423);
      expect((await suspended.owner.browser.get(`${base}/me`)).status).toBe(200);
      expect((await suspended.owner.browser.post(`${base}/_test/finance-export`)).status).toBe(201);
    });
  });

  describe('auditoria', () => {
    it('registra as ações e pagina por cursor', async () => {
      const base = `/orgs/${org.slug}/audit-logs`;
      const all = await org.owner.browser.get(`${base}?limit=200`);
      const actions = new Set((all.body.data as { action: string }[]).map((a) => a.action));
      for (const action of [
        'organization.create',
        'members.invite',
        'members.accept_invitation',
        'members.update_role',
        'members.revoke',
        'roles.create',
        'roles.update',
      ]) {
        expect(actions, action).toContain(action);
      }
      const first = await org.owner.browser.get(`${base}?limit=1`);
      expect(first.body.data).toHaveLength(1);
      expect(first.body.meta.nextCursor).toBe(first.body.data[0].id);
      const second = await org.owner.browser.get(`${base}?limit=1&cursor=${first.body.meta.nextCursor}`);
      expect(second.body.data[0].id < first.body.data[0].id).toBe(true);
      const invites = await org.owner.browser.get(`${base}?action=members.invite&limit=200`);
      expect((invites.body.data as { action: string }[]).every((a) => a.action === 'members.invite')).toBe(
        true,
      );
      // Nenhum e-mail ou token na auditoria.
      expect(JSON.stringify(all.body.data)).not.toMatch(/@example\.com|token/i);
    });
  });
});
