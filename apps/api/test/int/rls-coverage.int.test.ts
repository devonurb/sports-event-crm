import { PrismaClient } from '@prisma/client';
import { afterAll, describe, expect, it } from 'vitest';

/**
 * Teste de cobertura de RLS (DATABASE §8.2, roadmap S0-04): toda tabela com organization_id tem RLS
 * habilitada E forçada E ao menos uma política. Falha quando uma migração nova esquece crm_enable_tenant_rls.
 */
describe('cobertura de Row-Level Security', () => {
  const admin = new PrismaClient({ datasourceUrl: process.env.DATABASE_URL });

  afterAll(() => admin.$disconnect());

  it('toda tabela com organization_id está protegida', async () => {
    const rows = await admin.$queryRaw<{ table: string; rls: boolean; forced: boolean; policies: number }[]>`
      SELECT c.relname AS table,
             c.relrowsecurity AS rls,
             c.relforcerowsecurity AS forced,
             (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND c.relkind = 'r'
         AND EXISTS (SELECT 1 FROM pg_attribute a
                      WHERE a.attrelid = c.oid AND a.attname = 'organization_id' AND NOT a.attisdropped)
       ORDER BY 1`;

    expect(rows.length).toBeGreaterThanOrEqual(39);
    const unprotected = rows.filter((r) => !r.rls || !r.forced || r.policies === 0).map((r) => r.table);
    expect(unprotected).toEqual([]);
  });

  it('organizations também está protegida', async () => {
    const rows = await admin.$queryRaw<{ rls: boolean; forced: boolean }[]>`
      SELECT relrowsecurity AS rls, relforcerowsecurity AS forced FROM pg_class WHERE relname = 'organizations'`;
    expect(rows[0]).toEqual({ rls: true, forced: true });
  });

  it('o usuário de login da aplicação não é superusuário, não ignora RLS e não é dono de tabelas', async () => {
    const appRole = new URL(process.env.APP_DATABASE_URL!).username;
    const rows = await admin.$queryRaw<
      { bypass: boolean; superuser: boolean; owns: boolean; member: boolean }[]
    >`
      SELECT r.rolbypassrls AS bypass, r.rolsuper AS superuser,
             EXISTS (SELECT 1 FROM pg_tables t WHERE t.schemaname = 'public' AND t.tableowner = r.rolname) AS owns,
             pg_has_role(r.rolname, 'app_user', 'MEMBER') AS member
        FROM pg_roles r WHERE r.rolname = ${appRole}`;
    expect(rows).toEqual([{ bypass: false, superuser: false, owns: false, member: true }]);
  });
});
