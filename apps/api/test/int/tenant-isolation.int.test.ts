import { uuidv7 } from '@crm/shared-types';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadEnv } from '../../src/config/env';
import { PrismaService } from '../../src/database/prisma.service';
import { TenantDb } from '../../src/database/tenant-db';
import { createEvent, createOrganization, createSport } from '../support/factories';

/**
 * Isolamento entre organizações garantido pelo banco, sem filtro na aplicação (RBAC §11, "segunda barreira").
 * As consultas abaixo NÃO filtram por organization_id de propósito.
 */
describe('isolamento entre organizações (RLS)', () => {
  // connection_limit=1: todas as transações usam a MESMA conexão, para provar que o contexto não vaza
  // de uma transação para a seguinte quando a conexão volta ao pool.
  const url = new URL(process.env.APP_DATABASE_URL!);
  url.searchParams.set('connection_limit', '1');
  const prisma = new PrismaService(loadEnv({ ...process.env, APP_DATABASE_URL: url.toString() }));
  const db = new TenantDb(prisma);

  const orgA = uuidv7();
  const orgB = uuidv7();
  const userA = uuidv7();
  let eventA: string;
  let eventB: string;

  beforeAll(async () => {
    const sport = await createSport(prisma);
    eventA = await db.run({ organizationId: orgA, userId: null }, async (tx) => {
      await createOrganization(tx, orgA);
      return (await createEvent(tx, orgA, sport.id)).id;
    });
    eventB = await db.run({ organizationId: orgB, userId: null }, async (tx) => {
      await createOrganization(tx, orgB);
      return (await createEvent(tx, orgB, sport.id)).id;
    });
  });

  afterAll(() => prisma.$disconnect());

  it('cada organização só enxerga os próprios eventos', async () => {
    const seenByA = await db.run({ organizationId: orgA, userId: null }, (tx) => tx.event.findMany());
    const seenByB = await db.run({ organizationId: orgB, userId: null }, (tx) => tx.event.findMany());
    expect(seenByA.map((e) => e.id)).toEqual([eventA]);
    expect(seenByB.map((e) => e.id)).toEqual([eventB]);
  });

  it('busca direta pelo ID de outra organização não encontra nada', async () => {
    const found = await db.run({ organizationId: orgA, userId: null }, (tx) =>
      tx.event.findUnique({ where: { id: eventB } }),
    );
    expect(found).toBeNull();
  });

  it('sem contexto de organização nenhuma linha de tenant aparece (falha fechada)', async () => {
    expect(await prisma.event.findMany()).toEqual([]);
    expect(await prisma.organization.findMany()).toEqual([]);
    const outsideRun = await db.run({ organizationId: null, userId: null }, (tx) => tx.event.findMany());
    expect(outsideRun).toEqual([]);
  });

  it('o contexto não vaza para a próxima transação na mesma conexão', async () => {
    await db.run({ organizationId: orgA, userId: null }, (tx) => tx.event.count());
    // Mesma conexão (connection_limit=1), agora sem transação nem contexto.
    expect(await prisma.event.count()).toBe(0);
  });

  it('não grava dados em nome de outra organização', async () => {
    const sport = await createSport(prisma);
    await expect(
      db.run({ organizationId: orgA, userId: null }, (tx) => createEvent(tx, orgB, sport.id)),
    ).rejects.toThrow(/row-level security/);
  });

  it('não altera nem apaga dados de outra organização', async () => {
    const updated = await db.run({ organizationId: orgA, userId: null }, (tx) =>
      tx.event.updateMany({ where: { id: eventB }, data: { name: 'invadido' } }),
    );
    const deleted = await db.run({ organizationId: orgA, userId: null }, (tx) =>
      tx.event.deleteMany({ where: { id: eventB } }),
    );
    expect(updated.count).toBe(0);
    expect(deleted.count).toBe(0);
    const stillThere = await db.run({ organizationId: orgB, userId: null }, (tx) =>
      tx.event.findUnique({ where: { id: eventB } }),
    );
    expect(stillThere?.name).not.toBe('invadido');
  });

  it('não move um registro próprio para outra organização', async () => {
    await expect(
      db.run({ organizationId: orgA, userId: null }, (tx) =>
        tx.event.update({ where: { id: eventA }, data: { organizationId: orgB } }),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it('o usuário vê as próprias memberships e organizações sem organização ativa', async () => {
    await db.run({ organizationId: orgA, userId: null }, async (tx) => {
      const role = await tx.role.create({
        data: { id: uuidv7(), organizationId: orgA, key: 'owner', name: 'Proprietário', isSystem: true },
      });
      await tx.membership.create({
        data: {
          id: uuidv7(),
          organizationId: orgA,
          userId: null,
          roleId: role.id,
          invitedEmail: 'dona@example.com',
          status: 'INVITED',
        },
      });
    });
    // userId null na membership: o usuário ainda não existe (convite); nada aparece para userA.
    const before = await db.run({ organizationId: null, userId: userA }, (tx) => tx.membership.findMany());
    expect(before).toEqual([]);

    await prisma.user.create({
      data: { id: userA, email: `a-${userA}@example.com`, passwordHash: 'x', fullName: 'Usuária A' },
    });
    await db.run({ organizationId: orgA, userId: null }, (tx) =>
      tx.membership.updateMany({ data: { userId: userA, status: 'ACTIVE' } }),
    );

    const memberships = await db.run({ organizationId: null, userId: userA }, (tx) =>
      tx.membership.findMany(),
    );
    const organizations = await db.run({ organizationId: null, userId: userA }, (tx) =>
      tx.organization.findMany(),
    );
    expect(memberships.map((m) => m.organizationId)).toEqual([orgA]);
    expect(organizations.map((o) => o.id)).toEqual([orgA]);
    // Mas os dados operacionais continuam exigindo a organização ativa.
    expect(await db.run({ organizationId: null, userId: userA }, (tx) => tx.event.findMany())).toEqual([]);
  });

  it('recusa identificador malformado no contexto', async () => {
    await expect(db.run({ organizationId: "x' OR '1'='1", userId: null }, async () => 1)).rejects.toThrow(
      TypeError,
    );
  });
});

describe('invariantes no banco', () => {
  const prisma = new PrismaService(loadEnv());
  const db = new TenantDb(prisma);
  const org = uuidv7();
  let eventId: string;

  beforeAll(async () => {
    const sport = await createSport(prisma);
    eventId = await db.run({ organizationId: org, userId: null }, async (tx) => {
      await createOrganization(tx, org);
      return (await createEvent(tx, org, sport.id)).id;
    });
  });

  afterAll(() => prisma.$disconnect());

  it('inventário nunca passa da capacidade, mesmo com UPDATE direto', async () => {
    const inventoryId = uuidv7();
    await db.run({ organizationId: org, userId: null }, (tx) =>
      tx.inventory.create({
        data: {
          id: inventoryId,
          organizationId: org,
          eventId,
          scope: 'DIVISION',
          scopeId: uuidv7(),
          capacity: 2,
        },
      }),
    );
    await db.run({ organizationId: org, userId: null }, (tx) =>
      tx.inventory.update({ where: { id: inventoryId }, data: { reserved: { increment: 2 } } }),
    );
    await expect(
      db.run({ organizationId: org, userId: null }, (tx) =>
        tx.inventory.update({ where: { id: inventoryId }, data: { sold: { increment: 1 } } }),
      ),
    ).rejects.toThrow(/inventory_within_capacity/);
  });

  it('reserva condicional concorrente: 50 tentativas por 10 vagas → exatamente 10', async () => {
    const inventoryId = uuidv7();
    await db.run({ organizationId: org, userId: null }, (tx) =>
      tx.inventory.create({
        data: {
          id: inventoryId,
          organizationId: org,
          eventId,
          scope: 'BATCH',
          scopeId: uuidv7(),
          capacity: 10,
        },
      }),
    );
    const attempts = await Promise.all(
      Array.from({ length: 50 }, () =>
        db.run(
          { organizationId: org, userId: null },
          (tx) => tx.$queryRaw<{ id: string }[]>`
          UPDATE inventory SET reserved = reserved + 1
           WHERE id = ${inventoryId}::uuid AND (capacity IS NULL OR reserved + sold + 1 <= capacity)
          RETURNING id`,
        ),
      ),
    );
    expect(attempts.filter((rows) => rows.length === 1)).toHaveLength(10);
    const final = await db.run({ organizationId: org, userId: null }, (tx) =>
      tx.inventory.findUniqueOrThrow({ where: { id: inventoryId } }),
    );
    expect(final.reserved).toBe(10);
  });

  const entry = (transactionId: string, account: string, amountCents: bigint) => ({
    id: uuidv7(),
    organizationId: org,
    eventId,
    transactionId,
    account,
    amountCents,
    sourceType: 'PAYMENT' as const,
    sourceId: uuidv7(),
    occurredAt: new Date(),
  });

  it('ledger: transação balanceada é aceita; desbalanceada é recusada no commit', async () => {
    const ok = uuidv7();
    await db.run({ organizationId: org, userId: null }, (tx) =>
      tx.ledgerEntry.createMany({
        data: [
          entry(ok, 'gateway_receivable', 8910n),
          entry(ok, 'platform_fee', -720n),
          entry(ok, 'organizer_payable', -8190n),
        ],
      }),
    );
    const bad = uuidv7();
    await expect(
      db.run({ organizationId: org, userId: null }, (tx) =>
        tx.ledgerEntry.createMany({
          data: [entry(bad, 'gateway_receivable', 9000n), entry(bad, 'organizer_payable', -8190n)],
        }),
      ),
    ).rejects.toThrow(/ledger desbalanceado/);
    const persisted = await db.run({ organizationId: org, userId: null }, (tx) =>
      tx.ledgerEntry.count({ where: { transactionId: bad } }),
    );
    expect(persisted).toBe(0);
  });

  it('tabelas somente-inserção recusam UPDATE e DELETE para a aplicação', async () => {
    const txId = uuidv7();
    await db.run({ organizationId: org, userId: null }, (tx) =>
      tx.ledgerEntry.createMany({ data: [entry(txId, 'a', 100n), entry(txId, 'b', -100n)] }),
    );
    await expect(
      db.run({ organizationId: org, userId: null }, (tx) =>
        tx.ledgerEntry.updateMany({ where: { transactionId: txId }, data: { amountCents: 1n } }),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.run({ organizationId: org, userId: null }, (tx) =>
        tx.ledgerEntry.deleteMany({ where: { transactionId: txId } }),
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.run({ organizationId: org, userId: null }, (tx) => tx.auditLog.deleteMany({})),
    ).rejects.toThrow(/permission denied/);
  });

  it('auditoria de plataforma só é gravada sem organização ativa', async () => {
    const platformEntry = {
      id: uuidv7(),
      actorType: 'SYSTEM',
      action: 'test.platform',
      entityType: 'platform',
    };
    // createMany = INSERT sem RETURNING (ver comentário na migração roles_and_rls).
    await db.run({ organizationId: null, userId: null }, (tx) =>
      tx.auditLog.createMany({ data: [platformEntry] }),
    );
    await expect(
      db.run({ organizationId: org, userId: null }, (tx) =>
        tx.auditLog.createMany({ data: [{ ...platformEntry, id: uuidv7() }] }),
      ),
    ).rejects.toThrow(/row-level security/);
    // A aplicação não lê auditoria de plataforma, nem sem organização ativa.
    const visible = await db.run({ organizationId: null, userId: null }, (tx) =>
      tx.auditLog.findMany({ where: { id: platformEntry.id } }),
    );
    expect(visible).toEqual([]);
  });
});
