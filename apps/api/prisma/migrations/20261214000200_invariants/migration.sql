-- Invariantes que o Prisma não expressa (DATABASE §5, §6, §7, §11). São a última barreira:
-- mesmo um bug na aplicação não consegue gravar estes estados.

-- Vagas: nunca acima da capacidade (DATABASE §5.1).
ALTER TABLE inventory
  ADD CONSTRAINT inventory_counters_non_negative CHECK (reserved >= 0 AND sold >= 0),
  ADD CONSTRAINT inventory_capacity_non_negative CHECK (capacity IS NULL OR capacity >= 0),
  ADD CONSTRAINT inventory_within_capacity CHECK (capacity IS NULL OR reserved + sold <= capacity);

ALTER TABLE reservations ADD CONSTRAINT reservations_quantity_positive CHECK (quantity > 0);

CREATE INDEX reservations_active_expiry_idx ON reservations (expires_at) WHERE status = 'ACTIVE';

-- Valores monetários.
ALTER TABLE batches ADD CONSTRAINT batches_price_non_negative CHECK (price_cents >= 0);
ALTER TABLE coupons ADD CONSTRAINT coupons_value_non_negative CHECK (value >= 0);
ALTER TABLE coupons ADD CONSTRAINT coupons_percent_max CHECK (type <> 'PERCENT' OR value <= 10000);
ALTER TABLE orders ADD CONSTRAINT orders_amounts_non_negative
  CHECK (subtotal_cents >= 0 AND discount_cents >= 0 AND service_fee_cents >= 0 AND total_cents >= 0);
ALTER TABLE order_items ADD CONSTRAINT order_items_amounts_non_negative
  CHECK (unit_price_cents >= 0 AND discount_cents >= 0 AND service_fee_cents >= 0 AND total_cents >= 0
         AND refunded_cents >= 0);
-- Reembolso nunca excede o valor pago do item (PRD §7.5).
ALTER TABLE order_items ADD CONSTRAINT order_items_refund_within_total CHECK (refunded_cents <= total_cents);
ALTER TABLE payments ADD CONSTRAINT payments_amount_non_negative CHECK (amount_cents >= 0);
ALTER TABLE refunds ADD CONSTRAINT refunds_amount_positive CHECK (amount_cents > 0);

-- No máximo um pagamento aprovado por pedido (DATABASE §6).
CREATE UNIQUE INDEX payments_one_approved_per_order ON payments (order_id) WHERE status = 'APPROVED';

-- Deduplicação de participantes por documento dentro da organização (PRD RF52).
CREATE UNIQUE INDEX participants_org_document_hash_key
  ON participants (organization_id, document_hash) WHERE document_hash IS NOT NULL;

-- Categoria de classificação exige grupo; no máximo uma categoria vigente por grupo (SPORTS-ENGINE §2).
ALTER TABLE categories ADD CONSTRAINT categories_classification_group_required
  CHECK (kind <> 'CLASSIFICATION' OR classification_group IS NOT NULL);
CREATE UNIQUE INDEX registration_categories_one_per_group
  ON registration_categories (registration_id, classification_group)
  WHERE classification_group IS NOT NULL AND superseded_at IS NULL;

-- Ledger: cada transação soma zero (DATABASE §7). Trigger de constraint diferida: verifica no COMMIT,
-- depois que todas as partidas da transação foram inseridas.
CREATE OR REPLACE FUNCTION crm_check_ledger_balanced() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
DECLARE
  total numeric;
  currencies int;
BEGIN
  SELECT COALESCE(SUM(amount_cents), 0), COUNT(DISTINCT currency)
    INTO total, currencies
    FROM ledger_entries
   WHERE transaction_id = NEW.transaction_id;
  IF total <> 0 THEN
    RAISE EXCEPTION 'ledger desbalanceado: transação % soma %', NEW.transaction_id, total
      USING ERRCODE = 'check_violation';
  END IF;
  IF currencies > 1 THEN
    RAISE EXCEPTION 'ledger com moedas misturadas na transação %', NEW.transaction_id
      USING ERRCODE = 'check_violation';
  END IF;
  RETURN NULL;
END
$$;

CREATE CONSTRAINT TRIGGER ledger_entries_balanced
  AFTER INSERT ON ledger_entries
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION crm_check_ledger_balanced();

ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_amount_non_zero CHECK (amount_cents <> 0);
