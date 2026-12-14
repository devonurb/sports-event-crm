-- Papéis, privilégios e Row-Level Security (DATABASE §8, SECURITY-LGPD §12.2).
--
-- Papéis de grupo (NOLOGIN). Os usuários de login (ex.: crm_app) são criados pela infraestrutura
-- e recebem um destes grupos; senhas nunca ficam em migração.
--   app_user    API (sujeita à RLS; sem BYPASSRLS; sem DDL)
--   app_worker  workers assíncronos (sujeitos à RLS)
--   app_public  leitura pública (views criadas no S4)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_user') THEN
    CREATE ROLE app_user NOLOGIN NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_worker') THEN
    CREATE ROLE app_worker NOLOGIN NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_public') THEN
    CREATE ROLE app_public NOLOGIN NOBYPASSRLS;
  END IF;
END
$$;

-- Contexto da transação. NULLIF é necessário: depois que uma variável customizada é definida uma vez na
-- sessão, current_setting(..., true) passa a devolver '' (e não NULL) fora da transação que a definiu, e
-- ''::uuid falharia. Com NULLIF o resultado é NULL e a política não mostra nenhuma linha (falha fechada).
CREATE OR REPLACE FUNCTION crm_current_org() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.organization_id', true), '')::uuid $$;

CREATE OR REPLACE FUNCTION crm_current_user() RETURNS uuid
  LANGUAGE sql STABLE PARALLEL SAFE
  AS $$ SELECT NULLIF(current_setting('app.user_id', true), '')::uuid $$;

-- Política padrão de tenant. Toda nova tabela com organization_id deve chamar esta função na própria
-- migração; o teste de cobertura de RLS do CI falha se esquecer.
CREATE OR REPLACE FUNCTION crm_enable_tenant_rls(tbl regclass) RETURNS void
  LANGUAGE plpgsql
  AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', tbl);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', tbl);
  EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', tbl);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON %s USING (organization_id = crm_current_org()) '
    'WITH CHECK (organization_id = crm_current_org())',
    tbl);
END
$$;

SELECT crm_enable_tenant_rls(t::regclass) FROM unnest(ARRAY[
  'roles', 'role_permissions', 'memberships', 'membership_events',
  'events', 'event_counters', 'form_fields', 'divisions', 'division_versions',
  'categories', 'category_versions', 'batches', 'inventory', 'coupons',
  'event_documents', 'document_versions',
  'participants', 'guardianships', 'participant_documents',
  'orders', 'order_items', 'reservations', 'payments', 'refunds', 'ledger_entries',
  'registrations', 'registration_holders', 'registration_categories', 'registration_answers',
  'registration_status_history', 'checkins',
  'consent_records', 'retention_policies', 'data_subject_requests', 'notifications', 'audit_logs',
  'registration_imports', 'data_exports', 'support_sessions'
]) AS t;

-- O usuário vê as próprias memberships em todas as organizações (para listar organizações e
-- resolver a membership no TenantGuard antes de haver organização ativa).
CREATE POLICY own_memberships ON memberships FOR SELECT
  USING (user_id = crm_current_user());

-- Organizações: a ativa, e as de que o usuário é membro ativo (somente leitura).
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
CREATE POLICY current_organization ON organizations
  USING (id = crm_current_org())
  WITH CHECK (id = crm_current_org());
CREATE POLICY member_organizations ON organizations FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM memberships m
     WHERE m.organization_id = organizations.id
       AND m.user_id = crm_current_user()
       AND m.status = 'ACTIVE'));

-- Auditoria de ações de plataforma (organization_id nulo) só pode ser gravada sem organização ativa.
-- Não há política de SELECT para essas linhas: a aplicação grava, mas não lê (a leitura será do painel da
-- plataforma, com papel próprio). Por isso a gravação usa INSERT sem RETURNING (`createMany` no Prisma):
-- com RETURNING o PostgreSQL exige que a linha também passe numa política de SELECT.
CREATE POLICY platform_audit_insert ON audit_logs FOR INSERT
  WITH CHECK (organization_id IS NULL AND crm_current_org() IS NULL);

-- Privilégios.
GRANT USAGE ON SCHEMA public TO app_user, app_worker, app_public;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO app_user, app_worker;
-- O histórico de migrações não é da aplicação. Condicional: o banco "shadow" do `prisma migrate dev`
-- não tem esta tabela.
DO $$
BEGIN
  IF to_regclass('public._prisma_migrations') IS NOT NULL THEN
    REVOKE ALL ON "_prisma_migrations" FROM app_user, app_worker, app_public;
  END IF;
END
$$;
GRANT EXECUTE ON FUNCTION crm_current_org(), crm_current_user() TO app_user, app_worker, app_public;
REVOKE EXECUTE ON FUNCTION crm_enable_tenant_rls(regclass) FROM PUBLIC;

-- Tabelas somente-inserção (DATABASE §1.5): histórico e prova não se reescrevem.
REVOKE UPDATE, DELETE ON
  ledger_entries, audit_logs, registration_status_history, document_versions, consent_records
  FROM app_user, app_worker;
-- Revogação de consentimento grava revoked_at no próprio registro; nenhuma outra coluna muda.
GRANT UPDATE (revoked_at) ON consent_records TO app_user, app_worker;

-- Tabelas criadas por migrações futuras recebem os mesmos privilégios básicos.
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_user, app_worker;
