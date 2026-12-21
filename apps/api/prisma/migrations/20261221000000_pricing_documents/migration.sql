-- AlterTable
ALTER TABLE "batches" ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "coupons" ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "event_documents" ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "events" ADD COLUMN     "courtesy_limit" INTEGER;


-- Invariantes de lotes, cupons e cortesias (PRD RF24, RF26, RF27).
ALTER TABLE batches ADD CONSTRAINT batches_quantity_positive CHECK (quantity IS NULL OR quantity > 0);
ALTER TABLE batches ADD CONSTRAINT batches_period CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at);
CREATE UNIQUE INDEX batches_name_unique ON batches (division_id, lower(name));
ALTER TABLE coupons ADD CONSTRAINT coupons_code_format CHECK (code ~ '^[A-Z0-9][A-Z0-9_-]{2,29}$');
ALTER TABLE coupons ADD CONSTRAINT coupons_limits_positive
  CHECK ((max_uses IS NULL OR max_uses > 0) AND (max_uses_per_person IS NULL OR max_uses_per_person > 0)
     AND (min_order_cents IS NULL OR min_order_cents >= 0) AND used_count >= 0);
ALTER TABLE coupons ADD CONSTRAINT coupons_period CHECK (starts_at IS NULL OR ends_at IS NULL OR ends_at > starts_at);
ALTER TABLE events ADD CONSTRAINT events_courtesy_limit CHECK (courtesy_limit IS NULL OR courtesy_limit >= 0);

-- Documentos (PRD RF67): um por tipo e evento (exceto OTHER); versões são só inserção (privilégios revogados na
-- migração de papéis) e o gatilho cobre também quem tiver privilégio.
CREATE UNIQUE INDEX event_documents_kind_unique ON event_documents (event_id, kind) WHERE kind <> 'OTHER';
ALTER TABLE document_versions ADD CONSTRAINT document_versions_hash_format CHECK (content_hash ~ '^[0-9a-f]{64}$');
ALTER TABLE document_versions ADD CONSTRAINT document_versions_has_content
  CHECK (body_markdown IS NOT NULL OR storage_key IS NOT NULL);

CREATE FUNCTION crm_forbid_document_version_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'versão de documento é imutável' USING ERRCODE = 'check_violation';
END
$$;
CREATE TRIGGER document_versions_immutable BEFORE UPDATE OR DELETE ON document_versions
  FOR EACH ROW EXECUTE FUNCTION crm_forbid_document_version_change();

-- Superfície pública (API §4; ADR-0025): o slug é resolvido fora da RLS só para eventos visíveis; o resto da leitura
-- roda no contexto da organização do evento, em transação somente leitura.
CREATE FUNCTION crm_public_event(p_slug text) RETURNS TABLE (id uuid, organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT e.id, e.organization_id
    FROM events e
    JOIN organizations o ON o.id = e.organization_id
   WHERE e.slug = p_slug
     AND e.status IN ('PUBLISHED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')
     AND o.status <> 'SUSPENDED'
$$;
REVOKE ALL ON FUNCTION crm_public_event(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm_public_event(text) TO app_user;

-- Versão de documento pública: só de evento visível. Como em crm_event_slug_taken, a função roda como dono das
-- tabelas, sujeito à RLS forçada; estas policies valem só para o dono e só para leitura.
DO $$
BEGIN
  EXECUTE format('CREATE POLICY public_resolver ON event_documents FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY public_resolver ON document_versions FOR SELECT TO %I USING (true)', current_user);
END $$;

-- Versão de documento pública: só de evento visível.
CREATE FUNCTION crm_public_document_version(p_id uuid) RETURNS TABLE (organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT v.organization_id
    FROM document_versions v
    JOIN event_documents d ON d.id = v.document_id
    JOIN events e ON e.id = d.event_id
    JOIN organizations o ON o.id = e.organization_id
   WHERE v.id = p_id
     AND e.status IN ('PUBLISHED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')
     AND o.status <> 'SUSPENDED'
$$;
REVOKE ALL ON FUNCTION crm_public_document_version(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm_public_document_version(uuid) TO app_user;
