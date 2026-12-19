import { generateTotpSecret, hotp, parseKeyring, seal, totpStep } from '@crm/crypto';
import { DPA_VERSION, uuidv7 } from '@crm/shared-types';
import type { INestApplication } from '@nestjs/common';
import { expect } from 'vitest';
import { PrismaService } from '../../src/database/prisma.service';
import { PasswordService } from '../../src/modules/identity/password.service';
import { Browser } from './browser';

export const TEAM_PASSWORD = 'senha de teste longa o bastante';

export interface TestUser {
  id: string;
  email: string;
  browser: Browser;
}

let seq = 0;
const nextEmail = () => `membro${Date.now()}${seq++}@example.com`;

/** CNPJ válido aleatório (dígitos verificadores calculados), para cada organização de teste ser única. */
export function randomCnpj(): string {
  const base = Array.from({ length: 12 }, (_, i) =>
    i < 8 ? Math.floor(Math.random() * 10) : [0, 0, 0, 1][i - 8]!,
  );
  const digit = (nums: number[]) => {
    let sum = 0;
    let w = 2;
    for (let i = nums.length - 1; i >= 0; i--) {
      sum += nums[i]! * w;
      w = w === 9 ? 2 : w + 1;
    }
    const r = sum % 11;
    return r < 2 ? 0 : 11 - r;
  };
  const d1 = digit(base);
  const d2 = digit([...base, d1]);
  return [...base, d1, d2].join('');
}

/**
 * Cria uma pessoa com e-mail verificado (e MFA ativo, por padrão) e devolve um navegador já logado.
 * Com MFA, o login passa pela verificação do código, então a sessão nasce com step-up válido por 10 min.
 */
export async function signedInUser(
  app: INestApplication,
  opts: { email?: string; mfa?: boolean; fullName?: string } = {},
): Promise<TestUser> {
  const prisma = app.get(PrismaService);
  const passwords = app.get(PasswordService);
  const id = uuidv7();
  const email = opts.email ?? nextEmail();
  const mfa = opts.mfa ?? true;
  const secret = generateTotpSecret();
  await prisma.user.create({
    data: {
      id,
      email,
      fullName: opts.fullName ?? 'Pessoa de Teste',
      passwordHash: await passwords.hash(TEAM_PASSWORD),
      emailVerifiedAt: new Date(),
      ...(mfa
        ? {
            mfaEnabledAt: new Date(),
            mfaSecretEnc: new Uint8Array(
              seal(parseKeyring(process.env.ENCRYPTION_KEYS!), secret, `users.mfa_secret:${id}`),
            ),
          }
        : {}),
    },
  });
  const browser = await new Browser(app).primeCsrf();
  const login = await browser.post('/auth/login', { email, password: TEAM_PASSWORD });
  expect(login.status, JSON.stringify(login.body)).toBe(200);
  if (mfa) {
    const verify = await browser.post('/auth/mfa/verify', { code: hotp(secret, totpStep(Date.now())) });
    expect(verify.status, JSON.stringify(verify.body)).toBe(200);
  }
  return { id, email, browser };
}

export interface TestOrganization {
  id: string;
  slug: string;
  owner: TestUser;
  roles: Record<string, string>; // key → id
}

export async function createOrganization(app: INestApplication, owner?: TestUser): Promise<TestOrganization> {
  const user = owner ?? (await signedInUser(app));
  const slug = `org-${uuidv7().replace(/-/g, '').slice(-12)}`;
  const res = await user.browser.post('/orgs', {
    type: 'COMPANY',
    legalName: `${slug} Ltda`,
    tradeName: slug,
    document: randomCnpj(),
    slug,
    contactEmail: `contato@${slug}.example.com`,
    acceptDpa: true,
    dpaVersion: DPA_VERSION,
  });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const roles = await user.browser.get(`/orgs/${slug}/roles`);
  expect(roles.status).toBe(200);
  return {
    id: res.body.data.id,
    slug,
    owner: user,
    roles: Object.fromEntries((roles.body.data as { key: string; id: string }[]).map((r) => [r.key, r.id])),
  };
}

/** Lê o token selado do último convite enviado para o e-mail (o que o worker faria). */
export async function invitationToken(app: INestApplication, email: string): Promise<string> {
  const { PrismaClient } = await import('@prisma/client');
  const { open } = await import('@crm/crypto');
  const worker = new PrismaClient({ datasourceUrl: process.env.WORKER_DATABASE_URL });
  try {
    const row = await worker.notification.findFirstOrThrow({
      where: { recipient: email, template: 'organization_invitation' },
      orderBy: { createdAt: 'desc' },
    });
    const sealed = (row.payload as { sealed: string }).sealed;
    const secrets = JSON.parse(
      open(
        parseKeyring(process.env.ENCRYPTION_KEYS!),
        Buffer.from(sealed, 'base64'),
        `notifications.payload:${row.id}`,
      ).toString(),
    ) as { token: string };
    return secrets.token;
  } finally {
    await worker.$disconnect();
  }
}

/** Convida e aceita: devolve a pessoa já membro, com o id da membership. */
export async function addMember(
  app: INestApplication,
  org: TestOrganization,
  roleKey: string,
  opts: { mfa?: boolean; allEvents?: boolean; eventIds?: string[]; by?: TestUser } = {},
): Promise<TestUser & { membershipId: string }> {
  const member = await signedInUser(app, { mfa: opts.mfa });
  const inviter = opts.by ?? org.owner;
  const invite = await inviter.browser.post(`/orgs/${org.slug}/members/invitations`, {
    email: member.email,
    roleId: org.roles[roleKey],
    allEvents: opts.allEvents ?? true,
    eventIds: opts.eventIds ?? [],
  });
  expect(invite.status, JSON.stringify(invite.body)).toBe(201);
  const token = await invitationToken(app, member.email);
  const accept = await member.browser.post('/account/invitations/accept', { token });
  expect(accept.status, JSON.stringify(accept.body)).toBe(200);
  return { ...member, membershipId: invite.body.data.id };
}
