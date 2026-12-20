-- AlterTable
ALTER TABLE "categories" ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "divisions" ADD COLUMN     "capacity" INTEGER,
ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "events" ADD COLUMN     "capacity" INTEGER,
ADD COLUMN     "sport_sex_values" TEXT[] DEFAULT ARRAY['M', 'F']::TEXT[],
ADD COLUMN     "template_key" TEXT,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;

-- AlterTable
ALTER TABLE "form_fields" ADD COLUMN     "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "version" INTEGER NOT NULL DEFAULT 1;


-- Catálogo de modalidades (os mesmos ids de @crm/sport-configurations SPORTS). Os modelos vêm do pacote (ADR-0023).
INSERT INTO sports (id, slug, name, is_active) VALUES
  ('01940000-0000-7000-8000-000000000001', 'road-running', 'Corrida de rua', true),
  ('01940000-0000-7000-8000-000000000002', 'jiu-jitsu', 'Jiu-jitsu', true),
  ('01940000-0000-7000-8000-000000000003', 'futsal', 'Futsal', true),
  ('01940000-0000-7000-8000-000000000004', 'triathlon', 'Triathlon', true),
  ('01940000-0000-7000-8000-000000000005', 'other', 'Outra modalidade', true)
ON CONFLICT (id) DO UPDATE SET slug = EXCLUDED.slug, name = EXCLUDED.name;
REVOKE INSERT, UPDATE, DELETE ON sports, sport_templates FROM app_user, app_worker;

-- Invariantes de evento (PRD RF11).
ALTER TABLE events ADD CONSTRAINT events_slug_format
  CHECK (slug ~ '^[a-z0-9]([a-z0-9-]{1,78}[a-z0-9])$' AND slug NOT LIKE '%--%');
ALTER TABLE events ADD CONSTRAINT events_registration_window
  CHECK (registration_closes_at > registration_opens_at);
ALTER TABLE events ADD CONSTRAINT events_ends_after_start CHECK (ends_at IS NULL OR ends_at >= starts_at);
ALTER TABLE events ADD CONSTRAINT events_capacity_positive CHECK (capacity IS NULL OR capacity > 0);
ALTER TABLE events ADD CONSTRAINT events_sport_sex_values CHECK (cardinality(sport_sex_values) BETWEEN 1 AND 10);
ALTER TABLE divisions ADD CONSTRAINT divisions_capacity_positive CHECK (capacity IS NULL OR capacity > 0);
ALTER TABLE category_versions ADD CONSTRAINT category_versions_capacity_positive CHECK (capacity IS NULL OR capacity > 0);

-- Nome único entre as divisões (e categorias) vigentes; arquivadas não contam.
CREATE UNIQUE INDEX divisions_name_unique ON divisions (event_id, lower(name)) WHERE archived_at IS NULL;
CREATE UNIQUE INDEX categories_name_unique ON categories (division_id, lower(name)) WHERE archived_at IS NULL;

-- Campo de saúde não entra em regra (SPORTS-ENGINE §4); chave no formato dos fatos `field.<chave>`.
ALTER TABLE form_fields ADD CONSTRAINT form_fields_health_not_in_rules
  CHECK (NOT (data_class = 'HEALTH' AND usable_in_rules));
ALTER TABLE form_fields ADD CONSTRAINT form_fields_key_format CHECK (key ~ '^[a-z][a-zA-Z0-9_]{0,39}$');

-- Versões usadas por inscrições são imutáveis (SPORTS-ENGINE §7): a API cria versão nova; o banco garante.
CREATE FUNCTION crm_forbid_used_division_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM registrations WHERE division_version_id = OLD.id) THEN
    RAISE EXCEPTION 'division_version % já foi usada por inscrição e é imutável', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER division_versions_immutable_when_used
  BEFORE UPDATE OR DELETE ON division_versions FOR EACH ROW EXECUTE FUNCTION crm_forbid_used_division_version();

CREATE FUNCTION crm_forbid_used_category_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM registration_categories WHERE category_version_id = OLD.id) THEN
    RAISE EXCEPTION 'category_version % já foi usada por inscrição e é imutável', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER category_versions_immutable_when_used
  BEFORE UPDATE OR DELETE ON category_versions FOR EACH ROW EXECUTE FUNCTION crm_forbid_used_category_version();

-- Slug de evento é único na plataforma; com RLS o conflito não diz o campo (ver crm_organization_conflict).
DO $$
BEGIN
  EXECUTE format('CREATE POLICY uniqueness_probe ON events FOR SELECT TO %I USING (true)', current_user);
END $$;

CREATE FUNCTION crm_event_slug_taken(p_slug text) RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM events WHERE slug = p_slug)
$$;
REVOKE ALL ON FUNCTION crm_event_slug_taken(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm_event_slug_taken(text) TO app_user;
