-- S5: pedido público, reservas e expiração (API §4.1; DATABASE §5–6, §9).

-- Expiração varre pedidos abertos vencidos de todas as organizações.
CREATE INDEX orders_open_expiry_idx ON orders (expires_at) WHERE status = 'OPEN';
CREATE INDEX order_items_coupon_idx ON order_items (coupon_id) WHERE coupon_id IS NOT NULL;
CREATE INDEX registrations_division_status_idx ON registrations (division_id, status);
CREATE INDEX consent_records_registration_idx ON consent_records (registration_id);

ALTER TABLE event_counters ADD CONSTRAINT event_counters_positive CHECK (next_value > 0);
ALTER TABLE coupons ADD CONSTRAINT coupons_used_count_non_negative CHECK (used_count >= 0);
ALTER TABLE orders ADD CONSTRAINT orders_public_token_length CHECK (length(public_token) >= 22);
ALTER TABLE registrations ADD CONSTRAINT registrations_checkin_token_length CHECK (length(checkin_token) >= 22);

-- As funções abaixo rodam como dono das tabelas, sujeito à RLS forçada (como crm_public_event). Estas policies
-- valem só para o dono, e cada função limita o que lê e escreve.
DO $$
BEGIN
  EXECUTE format('CREATE POLICY public_resolver ON orders FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY order_expiry ON orders FOR UPDATE TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY order_expiry ON order_items FOR SELECT TO %I USING (true)', current_user);
  EXECUTE format('CREATE POLICY order_expiry ON reservations FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY order_expiry ON inventory FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY order_expiry ON registrations FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY order_expiry ON registration_status_history FOR INSERT TO %I WITH CHECK (true)', current_user);
  EXECUTE format('CREATE POLICY order_expiry ON coupons FOR ALL TO %I USING (true) WITH CHECK (true)', current_user);
END $$;

-- Link de acompanhamento do pedido (API §4.2): token de 128 bits; devolve só a organização para o contexto.
CREATE FUNCTION crm_public_order(p_token text) RETURNS TABLE (id uuid, organization_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT o.id, o.organization_id FROM orders o WHERE o.public_token = p_token
$$;
REVOKE ALL ON FUNCTION crm_public_order(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm_public_order(text) TO app_user;

-- Expiração de reservas (DATABASE §5.3; S5-06). Pedidos `OPEN` vencidos, em lotes, com SKIP LOCKED: duas
-- instâncias do worker não pegam o mesmo pedido, e um pedido que está sendo pago (linha travada) fica para depois.
-- O inventário é liberado na mesma ordem da reserva (evento, divisão, categoria, lote; depois id), para não haver
-- deadlock com quem está criando pedidos. Quem chega depois numa reserva já resolvida vê zero linhas e não mexe
-- no inventário.
CREATE FUNCTION crm_expire_orders(p_limit integer) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  o record;
  r record;
  expired integer := 0;
BEGIN
  FOR o IN
    SELECT id, organization_id FROM orders
     WHERE status = 'OPEN' AND expires_at <= now()
     ORDER BY expires_at
     LIMIT p_limit
     FOR UPDATE SKIP LOCKED
  LOOP
    FOR r IN
      SELECT res.id, res.inventory_id, res.quantity
        FROM reservations res
        JOIN inventory i ON i.id = res.inventory_id
       WHERE res.order_id = o.id AND res.status = 'ACTIVE'
       ORDER BY array_position(ARRAY['EVENT','DIVISION','CATEGORY','BATCH'], i.scope::text), i.scope_id
    LOOP
      UPDATE reservations SET status = 'EXPIRED', resolved_at = now()
       WHERE id = r.id AND status = 'ACTIVE';
      IF FOUND THEN
        UPDATE inventory SET reserved = reserved - r.quantity WHERE id = r.inventory_id;
      END IF;
    END LOOP;

    UPDATE coupons c SET used_count = used_count - 1
     WHERE c.id IN (SELECT DISTINCT coupon_id FROM order_items WHERE order_id = o.id AND coupon_id IS NOT NULL)
       AND c.used_count > 0;

    INSERT INTO registration_status_history
      (id, organization_id, registration_id, from_status, to_status, reason, actor_type, created_at)
    SELECT gen_random_uuid(), reg.organization_id, reg.id, 'PENDING', 'EXPIRED', 'RESERVATION_EXPIRED', 'SYSTEM', now()
      FROM registrations reg
      JOIN order_items oi ON oi.registration_id = reg.id
     WHERE oi.order_id = o.id AND reg.status = 'PENDING';

    UPDATE registrations reg SET status = 'EXPIRED', updated_at = now()
      FROM order_items oi
     WHERE oi.registration_id = reg.id AND oi.order_id = o.id AND reg.status = 'PENDING';

    UPDATE orders SET status = 'EXPIRED', updated_at = now() WHERE id = o.id;
    expired := expired + 1;
  END LOOP;
  RETURN expired;
END
$$;
REVOKE ALL ON FUNCTION crm_expire_orders(integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION crm_expire_orders(integer) TO app_worker, app_user;
