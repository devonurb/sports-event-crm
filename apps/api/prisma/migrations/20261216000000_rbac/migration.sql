-- DropIndex
DROP INDEX "memberships_organization_id_user_id_key";

-- AlterTable
ALTER TABLE "memberships" ADD COLUMN     "accepted_at" TIMESTAMP(3),
ADD COLUMN     "invited_by_id" UUID,
ADD COLUMN     "revoked_at" TIMESTAMP(3),
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL;

-- AlterTable
ALTER TABLE "organizations" ADD COLUMN     "slug" TEXT NOT NULL,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "roles" ADD COLUMN     "deleted_at" TIMESTAMP(3),
ADD COLUMN     "description" TEXT,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- CreateIndex
CREATE INDEX "memberships_user_id_idx" ON "memberships"("user_id");

-- CreateIndex
CREATE INDEX "memberships_organization_id_status_idx" ON "memberships"("organization_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_slug_key" ON "organizations"("slug");

-- AddForeignKey
ALTER TABLE "memberships" ADD CONSTRAINT "memberships_invited_by_id_fkey" FOREIGN KEY ("invited_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ---------------------------------------------------------------------------------------------------------
-- Escrito à mão (RBAC §2, §4.2; API §2.6).
-- ---------------------------------------------------------------------------------------------------------

-- Slug da organização: usado na rota /orgs/{slug}.
ALTER TABLE organizations ADD CONSTRAINT organizations_slug_format
  CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{1,38}[a-z0-9])$' AND slug NOT LIKE '%--%');

-- Convite: e-mail em minúsculas (a comparação no aceite é exata, R6); membership ativa sempre tem usuário.
ALTER TABLE memberships ADD CONSTRAINT memberships_invited_email_lowercase CHECK (invited_email = lower(invited_email));
ALTER TABLE memberships ADD CONSTRAINT memberships_active_has_user CHECK (status <> 'ACTIVE' OR user_id IS NOT NULL);

-- No máximo uma membership não revogada por pessoa e organização (RBAC §2). Revogadas ficam como histórico,
-- e a pessoa pode ser convidada de novo.
CREATE UNIQUE INDEX memberships_one_live_per_user ON memberships (organization_id, user_id)
  WHERE status <> 'REVOKED' AND user_id IS NOT NULL;
CREATE UNIQUE INDEX memberships_one_live_per_email ON memberships (organization_id, invited_email)
  WHERE status <> 'REVOKED';

-- A pessoa vê o papel das próprias memberships ativas sem organização ativa (lista de organizações em
-- GET /account e o seletor de organização). Só leitura; papéis de outras pessoas continuam invisíveis.
CREATE POLICY member_roles ON roles FOR SELECT
  USING (EXISTS (
    SELECT 1 FROM memberships m
     WHERE m.role_id = roles.id
       AND m.user_id = crm_current_user()
       AND m.status = 'ACTIVE'));

-- Catálogo de permissões: gerado de packages/shared-types/src/permissions.ts. O teste de integração
-- `permissions-catalog` falha se a tabela e o código divergirem; mudanças entram por nova migração.
INSERT INTO permissions (key, description, scope, sensitivity, requires_mfa) VALUES
  ('organization.read', 'Ver dados da organização', 'ORGANIZATION', 'LOW', false),
  ('organization.update', 'Editar dados, logotipo, endereço', 'ORGANIZATION', 'MEDIUM', false),
  ('organization.update_payout_account', 'Alterar conta de recebimento de repasses', 'ORGANIZATION', 'HIGH', true),
  ('members.read', 'Listar membros e papéis', 'ORGANIZATION', 'LOW', false),
  ('members.invite', 'Convidar membros', 'ORGANIZATION', 'MEDIUM', false),
  ('members.update_role', 'Trocar papel ou escopo de eventos de um membro', 'ORGANIZATION', 'HIGH', true),
  ('members.revoke', 'Revogar acesso de um membro', 'ORGANIZATION', 'MEDIUM', true),
  ('roles.manage', 'Criar, editar e excluir papéis personalizados', 'ORGANIZATION', 'HIGH', true),
  ('audit.read', 'Ver trilha de auditoria', 'ORGANIZATION', 'MEDIUM', false),
  ('settings.privacy', 'Políticas de retenção, documentos da organização', 'ORGANIZATION', 'HIGH', true),
  ('events.create', 'Criar e duplicar eventos', 'ORGANIZATION', 'MEDIUM', false),
  ('events.read', 'Ver configuração do evento, inclusive rascunhos', 'EVENT', 'LOW', false),
  ('events.update', 'Editar dados, estrutura esportiva, campos, documentos', 'EVENT', 'MEDIUM', false),
  ('events.publish', 'Publicar, pausar e retomar inscrições', 'EVENT', 'MEDIUM', false),
  ('events.cancel', 'Cancelar evento (reembolso em massa)', 'EVENT', 'HIGH', true),
  ('pricing.manage', 'Lotes, preços e taxa de serviço repassada', 'EVENT', 'MEDIUM', false),
  ('coupons.manage', 'Criar, editar e desativar cupons', 'EVENT', 'MEDIUM', false),
  ('courtesies.issue', 'Emitir cortesias', 'EVENT', 'MEDIUM', false),
  ('registrations.read', 'Listar e ver inscrições', 'EVENT', 'MEDIUM', false),
  ('registrations.create_manual', 'Inscrição manual e importação', 'EVENT', 'MEDIUM', false),
  ('registrations.change_category', 'Trocar divisão ou categoria', 'EVENT', 'MEDIUM', false),
  ('registrations.transfer', 'Transferir titularidade', 'EVENT', 'MEDIUM', false),
  ('registrations.cancel', 'Cancelar inscrição', 'EVENT', 'MEDIUM', false),
  ('registrations.reclassify', 'Reclassificar inscritos', 'EVENT', 'MEDIUM', false),
  ('participants.read_contact', 'Ver e-mail e telefone', 'EVENT', 'MEDIUM', false),
  ('participants.read_document', 'Ver documento sem máscara', 'EVENT', 'MEDIUM', false),
  ('participants.read_sensitive', 'Ver respostas sensíveis', 'EVENT', 'HIGH', false),
  ('participants.read_health', 'Ver dados e documentos de saúde', 'EVENT', 'HIGH', true),
  ('participants.update', 'Corrigir dados cadastrais do participante', 'EVENT', 'MEDIUM', false),
  ('participants.export', 'Exportar lista de participantes', 'EVENT', 'HIGH', true),
  ('finance.read_event', 'Painel financeiro do evento', 'EVENT', 'MEDIUM', false),
  ('finance.read_org', 'Painel consolidado, extrato e repasses', 'ORGANIZATION', 'MEDIUM', false),
  ('finance.export', 'Exportar extrato', 'ORGANIZATION', 'MEDIUM', true),
  ('orders.read', 'Ver pedidos e pagamentos', 'EVENT', 'MEDIUM', false),
  ('refunds.request', 'Solicitar reembolso', 'EVENT', 'MEDIUM', false),
  ('refunds.approve', 'Aprovar e executar reembolso', 'EVENT', 'HIGH', true),
  ('payouts.manage', 'Registrar e conciliar repasses', 'ORGANIZATION', 'HIGH', true),
  ('checkin.perform', 'Credenciar participantes', 'EVENT', 'LOW', false),
  ('checkin.undo', 'Desfazer um check-in', 'EVENT', 'MEDIUM', false),
  ('bibs.manage', 'Faixas e números de peito', 'EVENT', 'MEDIUM', false),
  ('results.manage', 'Importar, corrigir e publicar resultados', 'EVENT', 'MEDIUM', false),
  ('communications.send_operational', 'Enviar aviso operacional aos inscritos', 'EVENT', 'MEDIUM', false),
  ('communications.send_marketing', 'Campanhas para quem consentiu', 'ORGANIZATION', 'MEDIUM', false),
  ('support.manage', 'Chamados e solicitações dos atletas', 'EVENT', 'MEDIUM', false),
  ('privacy_requests.manage', 'Atender solicitações de titulares', 'ORGANIZATION', 'HIGH', true)
ON CONFLICT (key) DO UPDATE SET description = EXCLUDED.description, scope = EXCLUDED.scope,
  sensitivity = EXCLUDED.sensitivity, requires_mfa = EXCLUDED.requires_mfa;

-- O catálogo só muda por migração: a aplicação lê, não escreve.
REVOKE INSERT, UPDATE, DELETE ON permissions FROM app_user, app_worker;

-- Conflito de unicidade ao criar organização (SLUG_TAKEN / ORGANIZATION_EXISTS).
-- Com RLS, o Postgres omite o DETAIL da violação de unicidade e o Prisma não sabe qual coluna conflitou.
-- Esta função (SECURITY DEFINER, do dono da tabela) responde só "qual campo já existe", nada mais:
-- é a mesma informação que a violação já revela. A policy abaixo vale apenas para o dono da tabela.
DO $$
BEGIN
  EXECUTE format(
    'CREATE POLICY uniqueness_probe ON organizations FOR SELECT TO %I USING (true)', current_user);
END $$;

CREATE FUNCTION crm_organization_conflict(p_slug text, p_document_hash text, p_code_prefix text)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT CASE
    WHEN EXISTS (SELECT 1 FROM organizations WHERE slug = p_slug) THEN 'slug'
    WHEN EXISTS (SELECT 1 FROM organizations WHERE document_hash = p_document_hash) THEN 'document_hash'
    WHEN EXISTS (SELECT 1 FROM organizations WHERE code_prefix = p_code_prefix) THEN 'code_prefix'
  END
$$;
REVOKE ALL ON FUNCTION crm_organization_conflict(text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm_organization_conflict(text, text, text) TO app_user;
