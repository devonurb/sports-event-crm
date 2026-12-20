import { uuidv7 } from '@crm/shared-types';
import type { Prisma, PrismaClient } from '@prisma/client';
import { createHash } from 'node:crypto';

type Db = PrismaClient | Prisma.TransactionClient;

const unique = () => uuidv7().replace(/-/g, '').slice(-10);

/** As modalidades vêm da migração (o papel da aplicação não grava em `sports`). */
export async function createSport(db: Db) {
  return db.sport.findUniqueOrThrow({ where: { slug: 'road-running' } });
}

/** Precisa rodar com `app.organization_id` igual ao id gerado (a RLS confere no INSERT). */
export async function createOrganization(db: Db, id: string) {
  const suffix = unique();
  return db.organization.create({
    data: {
      id,
      type: 'COMPANY',
      slug: `org-${suffix}`,
      legalName: `Org ${suffix} Ltda`,
      tradeName: `Org ${suffix}`,
      documentEnc: Buffer.from('cifrado'),
      documentHash: createHash('sha256').update(suffix).digest('hex'),
      codePrefix: `O${suffix}`.toUpperCase(),
      contactEmail: `contato-${suffix}@example.com`,
    },
  });
}

export async function createEvent(db: Db, organizationId: string, sportId: string) {
  const suffix = unique();
  return db.event.create({
    data: {
      id: uuidv7(),
      organizationId,
      sportId,
      slug: `evento-${suffix}`,
      codePrefix: `E${suffix}`.toUpperCase(),
      name: `Evento ${suffix}`,
      startsAt: new Date('2027-05-16T10:00:00Z'),
      venue: { name: 'Parque' },
      registrationOpensAt: new Date('2027-01-01T00:00:00Z'),
      registrationClosesAt: new Date('2027-05-10T00:00:00Z'),
    },
  });
}
