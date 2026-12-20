-- Apply after supabase-crm-multiple-client-deals.sql.
BEGIN;
ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS rental_price numeric;
ALTER TABLE public.properties DROP CONSTRAINT IF EXISTS properties_dual_prices_check;
ALTER TABLE public.properties ADD CONSTRAINT properties_dual_prices_check CHECK (
  deal_type IS DISTINCT FROM 'both' OR (price IS NOT NULL AND price > 0 AND rental_price IS NOT NULL AND rental_price > 0));

CREATE OR REPLACE FUNCTION public.crm_catalog_deal_object(p_source text, p_ref text, p_category text, p_lock boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  object_row jsonb;
  owner_name text;
  direction text;
  lock_clause text := CASE WHEN p_lock THEN ' FOR UPDATE' ELSE '' END;
BEGIN
  IF p_source = 'ours' AND p_ref ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
    EXECUTE 'SELECT to_jsonb(p) FROM public.properties p WHERE id = $1' || lock_clause
      INTO object_row USING p_ref::uuid;
    IF object_row IS NOT NULL AND object_row ->> 'status' IS DISTINCT FROM 'Активно' THEN
      IF object_row ->> 'deal_type' = 'both' AND object_row ->> 'status' = 'Сдано' THEN
        RAISE EXCEPTION 'Объект сдан. Продажа и повторная аренда доступны после освобождения';
      END IF;
      RAISE EXCEPTION 'Этот объект сейчас недоступен';
    END IF;
  ELSIF p_source = 'krisha' AND p_ref ~ '^[1-9][0-9]{0,15}$' THEN
    EXECUTE 'SELECT to_jsonb(k) FROM public.objects k WHERE krisha_id = $1 ORDER BY id LIMIT 1' || lock_clause
      INTO object_row USING p_ref::bigint;
    IF object_row IS NOT NULL AND (object_row ->> 'is_active' IS DISTINCT FROM 'true'
      OR object_row ->> 'crm_deal_status' IS DISTINCT FROM 'available') THEN
      RAISE EXCEPTION 'Это объявление сейчас недоступно';
    END IF;
  END IF;
  IF object_row IS NULL THEN RAISE EXCEPTION 'Выберите существующий объект'; END IF;
  direction := public.crm_catalog_direction(object_row ->> 'deal_type');
  IF direction IS NOT NULL AND direction IS DISTINCT FROM p_category THEN
    RAISE EXCEPTION 'Направление объекта не совпадает с направлением сделки';
  END IF;
  IF object_row ->> 'crm_owner_table' = 'owners' THEN
    SELECT name INTO owner_name FROM public.owners WHERE id = (object_row ->> 'crm_owner_id')::bigint;
  END IF;
  IF NULLIF(btrim(owner_name), '') IS NULL THEN
    RAISE EXCEPTION 'Сначала привяжите объект к карточке собственника';
  END IF;
  IF p_source = 'ours' AND object_row ->> 'deal_type' = 'both' AND p_category = 'arenda' THEN
    object_row := jsonb_set(object_row, '{price}', object_row -> 'rental_price');
  END IF;
  RETURN object_row || jsonb_build_object('owner_name', owner_name);
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_mark_catalog_object(p_source text, p_ref text, p_category text)
RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF p_source = 'ours' THEN
    UPDATE public.properties SET deal_type = CASE WHEN deal_type = 'both' THEN 'both' ELSE p_category END,
      status = CASE WHEN p_category = 'arenda' THEN 'Сдано' ELSE 'Продано' END WHERE id = p_ref::uuid;
  ELSE
    UPDATE public.objects SET deal_type = CASE WHEN p_category = 'arenda' THEN 'Аренда' ELSE 'Продажа' END,
      crm_deal_status = CASE WHEN p_category = 'arenda' THEN 'rented' ELSE 'sold' END WHERE krisha_id = p_ref::bigint;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_clear_rental_on_status_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'properties' THEN
    IF OLD.deal_type = 'both' AND OLD.status = 'Сдано' THEN
      IF NEW.deal_type IS DISTINCT FROM OLD.deal_type OR NEW.status NOT IN ('Сдано', 'Активно') THEN
        RAISE EXCEPTION 'Сначала освободите объект: действует аренда';
      END IF;
    END IF;
    IF OLD.status IS DISTINCT FROM NEW.status THEN NEW.crm_rental_id := NULL; END IF;
  ELSE
    IF OLD.crm_deal_status IS DISTINCT FROM NEW.crm_deal_status THEN NEW.crm_rental_id := NULL; END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS crm_clear_rental_on_status_change ON public.properties;
CREATE TRIGGER crm_clear_rental_on_status_change BEFORE UPDATE OF status, deal_type ON public.properties
  FOR EACH ROW EXECUTE FUNCTION public.crm_clear_rental_on_status_change();

-- Confirmed early release ends the lease and restores the same property. Lock the lease first,
-- just like the expiry worker, then update only the rental that still holds this property.
CREATE OR REPLACE FUNCTION public.crm_reopen_property(p_id uuid, p_owner_id bigint)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  lease_id uuid;
  lease_table text;
  candidate text;
  deal_id bigint;
  result jsonb;
BEGIN
  SELECT crm_rental_id INTO lease_id FROM public.properties WHERE id = p_id AND status = 'Сдано'
    AND (p_owner_id IS NULL OR (crm_owner_table = 'owners' AND crm_owner_id = p_owner_id));
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF lease_id IS NOT NULL THEN
    FOREACH candidate IN ARRAY ARRAY['deals_kvartiry','deals_pomescheniya','deals_zemlya'] LOOP
      EXECUTE format('SELECT id FROM public.%I WHERE rental_id = $1 AND rental_released_at IS NULL FOR UPDATE', candidate) INTO deal_id USING lease_id;
      IF deal_id IS NOT NULL THEN lease_table := candidate; EXIT; END IF;
    END LOOP;
  END IF;
  UPDATE public.properties SET status = 'Активно', crm_rental_id = NULL
    WHERE id = p_id AND status = 'Сдано' AND crm_rental_id IS NOT DISTINCT FROM lease_id
      AND (p_owner_id IS NULL OR (crm_owner_table = 'owners' AND crm_owner_id = p_owner_id))
    RETURNING jsonb_build_object('title', title) INTO result;
  IF result IS NOT NULL AND lease_table IS NOT NULL THEN
    EXECUTE format('UPDATE public.%I SET rental_released_at = now() WHERE id = $1 AND rental_id = $2', lease_table) USING deal_id, lease_id;
  END IF;
  RETURN result;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.crm_reopen_property(uuid,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_reopen_property(uuid,bigint) TO service_role;

CREATE OR REPLACE FUNCTION public.list_catalog_owners(
  p_query text, p_kind text, p_status text, p_direction text, p_limit int, p_offset int, p_owner_id bigint DEFAULT NULL
)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT to_jsonb(o) || jsonb_build_object('rental_status', state.rental, 'sale_status', state.sale)
  FROM public.owners o
  CROSS JOIN LATERAL (
    SELECT CASE WHEN count(*) FILTER (WHERE direction = 'arenda') = 0 THEN NULL
                WHEN bool_or(state = 'active') FILTER (WHERE direction = 'arenda') THEN 'active'
                WHEN bool_or(state = 'paused') FILTER (WHERE direction = 'arenda') THEN 'paused' ELSE 'completed' END AS rental,
           CASE WHEN count(*) FILTER (WHERE direction = 'pokupka') = 0 THEN NULL
                WHEN bool_or(state = 'active') FILTER (WHERE direction = 'pokupka') THEN 'active'
                WHEN bool_or(state = 'paused') FILTER (WHERE direction = 'pokupka') THEN 'paused' ELSE 'completed' END AS sale,
           bool_or(kind = p_kind) AS matches_kind
    FROM (
      SELECT d.direction, CASE WHEN p.status = 'Активно' THEN 'active'
        WHEN p.status = 'Сдано' OR p.crm_deal_status = 'rented' THEN 'paused'
        WHEN p.status = 'Продано' OR p.crm_deal_status = 'sold' THEN 'completed'
        WHEN d.direction = 'arenda' THEN 'paused' ELSE 'completed' END AS state, p.property_type AS kind
      FROM public.properties p
      CROSS JOIN LATERAL unnest(CASE WHEN p.deal_type = 'both' THEN ARRAY['arenda','pokupka']
        ELSE ARRAY[CASE p.crm_deal_status WHEN 'rented' THEN 'arenda' WHEN 'sold' THEN 'pokupka' ELSE public.crm_catalog_direction(p.deal_type) END] END) AS d(direction)
      WHERE p.crm_owner_table = 'owners' AND p.crm_owner_id = o.id
        AND (p.status IN ('Активно','Сдано','Продано') OR p.crm_deal_status IN ('rented', 'sold'))
      UNION ALL
      SELECT public.crm_catalog_direction(k.deal_type), CASE WHEN k.crm_deal_status = 'available' AND k.is_active THEN 'active'
        WHEN public.crm_catalog_direction(k.deal_type) = 'arenda' THEN 'paused' ELSE 'completed' END, k.prop_type
      FROM public.objects k WHERE k.crm_owner_table = 'owners' AND k.crm_owner_id = o.id
        AND (k.is_active OR k.crm_deal_status IN ('rented', 'sold'))
    ) related
  ) state
  WHERE public.crm_can_access('owners', o.id::text)
    AND (p_owner_id IS NULL OR o.id = p_owner_id)
    AND (NULLIF(p_direction, '') IS NULL OR
      (p_direction = 'arenda' AND state.rental IS NOT NULL) OR (p_direction = 'pokupka' AND state.sale IS NOT NULL))
    AND (NULLIF(p_status, '') IS NULL OR (p_status = 'archived' AND o.status = 'archived') OR
      (o.status <> 'archived' AND (
        (p_direction = 'arenda' AND state.rental = p_status) OR (p_direction = 'pokupka' AND state.sale = p_status)
        OR (NULLIF(p_direction, '') IS NULL AND (
          state.rental = p_status OR state.sale = p_status OR (state.rental IS NULL AND state.sale IS NULL AND o.status = p_status))))))
    AND (NULLIF(p_query, '') IS NULL OR o.name ILIKE '%' || p_query || '%' OR o.phone ILIKE '%' || p_query || '%'
      OR COALESCE(o.object_details ->> 'address', o.legacy_data ->> 'address') ILIKE '%' || p_query || '%')
    AND (NULLIF(p_kind, '') IS NULL OR state.matches_kind OR COALESCE(o.object_details ->> 'type', CASE o.legacy_table
      WHEN 'owners_kvartiry' THEN 'Квартира' WHEN 'owners_doma' THEN 'Дом'
      WHEN 'owners_pomescheniya' THEN 'Помещение' WHEN 'owners_zemlya' THEN 'Участок' END) = p_kind)
  ORDER BY o.created_at DESC, o.id DESC
  LIMIT least(greatest(p_limit, 1), 200) OFFSET greatest(p_offset, 0)
$$;

CREATE OR REPLACE FUNCTION public.list_catalog_owners_sorted(
  p_query text, p_kind text, p_status text, p_direction text, p_limit int, p_offset int, p_owner_id bigint, p_sort text, p_broker_id bigint
)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT to_jsonb(o) || jsonb_build_object('rental_status', state.rental, 'sale_status', state.sale)
  FROM public.owners o
  CROSS JOIN LATERAL (
    SELECT CASE WHEN count(*) FILTER (WHERE direction = 'arenda') = 0 THEN NULL
                WHEN bool_or(state = 'active') FILTER (WHERE direction = 'arenda') THEN 'active'
                WHEN bool_or(state = 'paused') FILTER (WHERE direction = 'arenda') THEN 'paused' ELSE 'completed' END AS rental,
           CASE WHEN count(*) FILTER (WHERE direction = 'pokupka') = 0 THEN NULL
                WHEN bool_or(state = 'active') FILTER (WHERE direction = 'pokupka') THEN 'active'
                WHEN bool_or(state = 'paused') FILTER (WHERE direction = 'pokupka') THEN 'paused' ELSE 'completed' END AS sale,
           bool_or(kind = p_kind) AS matches_kind
    FROM (
      SELECT d.direction, CASE WHEN p.status = 'Активно' THEN 'active'
        WHEN p.status = 'Сдано' OR p.crm_deal_status = 'rented' THEN 'paused'
        WHEN p.status = 'Продано' OR p.crm_deal_status = 'sold' THEN 'completed'
        WHEN d.direction = 'arenda' THEN 'paused' ELSE 'completed' END AS state, p.property_type AS kind
      FROM public.properties p
      CROSS JOIN LATERAL unnest(CASE WHEN p.deal_type = 'both' THEN ARRAY['arenda','pokupka']
        ELSE ARRAY[CASE p.crm_deal_status WHEN 'rented' THEN 'arenda' WHEN 'sold' THEN 'pokupka' ELSE public.crm_catalog_direction(p.deal_type) END] END) AS d(direction)
      WHERE p.crm_owner_table = 'owners' AND p.crm_owner_id = o.id
        AND (p.status IN ('Активно','Сдано','Продано') OR p.crm_deal_status IN ('rented', 'sold'))
      UNION ALL
      SELECT public.crm_catalog_direction(k.deal_type), CASE WHEN k.crm_deal_status = 'available' AND k.is_active THEN 'active'
        WHEN public.crm_catalog_direction(k.deal_type) = 'arenda' THEN 'paused' ELSE 'completed' END, k.prop_type
      FROM public.objects k WHERE k.crm_owner_table = 'owners' AND k.crm_owner_id = o.id
        AND (k.is_active OR k.crm_deal_status IN ('rented', 'sold'))
    ) related
  ) state
  WHERE public.crm_can_access('owners', o.id::text)
    AND (p_owner_id IS NULL OR o.id = p_owner_id)
    AND (p_broker_id IS NULL OR o.broker_id = p_broker_id)
    AND (NULLIF(p_direction, '') IS NULL OR
      (p_direction = 'arenda' AND state.rental IS NOT NULL) OR (p_direction = 'pokupka' AND state.sale IS NOT NULL))
    AND (NULLIF(p_status, '') IS NULL OR (p_status = 'archived' AND o.status = 'archived') OR
      (o.status <> 'archived' AND (
        (p_direction = 'arenda' AND state.rental = p_status) OR (p_direction = 'pokupka' AND state.sale = p_status)
        OR (NULLIF(p_direction, '') IS NULL AND (
          state.rental = p_status OR state.sale = p_status OR (state.rental IS NULL AND state.sale IS NULL AND o.status = p_status))))))
    AND (NULLIF(p_query, '') IS NULL OR o.name ILIKE '%' || p_query || '%' OR o.phone ILIKE '%' || p_query || '%'
      OR COALESCE(o.object_details ->> 'address', o.legacy_data ->> 'address') ILIKE '%' || p_query || '%')
    AND (NULLIF(p_kind, '') IS NULL OR state.matches_kind OR COALESCE(o.object_details ->> 'type', CASE o.legacy_table
      WHEN 'owners_kvartiry' THEN 'Квартира' WHEN 'owners_doma' THEN 'Дом'
      WHEN 'owners_pomescheniya' THEN 'Помещение' WHEN 'owners_zemlya' THEN 'Участок' END) = p_kind)
  ORDER BY CASE WHEN p_sort = 'name' THEN lower(o.name) END ASC NULLS LAST,
    CASE WHEN p_sort = 'oldest' THEN o.created_at END ASC NULLS LAST,
    CASE WHEN p_sort <> 'oldest' THEN o.created_at END DESC NULLS LAST, o.id DESC
  LIMIT least(greatest(p_limit, 1), 200) OFFSET greatest(p_offset, 0)
$$;

CREATE OR REPLACE FUNCTION public.crm_insights(p_from timestamptz, p_to timestamptz, p_category text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a timestamptz := COALESCE(p_from, '-infinity'::timestamptz);
  b timestamptz := COALESCE(p_to, 'infinity'::timestamptz);
  local_today date := (now() AT TIME ZONE 'Asia/Almaty')::date;
  result jsonb;
BEGIN
  IF NOT public.crm_can_manage() THEN RAISE EXCEPTION 'Нет доступа'; END IF;
  WITH client_rows AS (
    SELECT 'clients_arenda' AS tbl, id, type, date, created_at, completed, source, broker_id, archived_at FROM public.clients_arenda
      WHERE p_category IS NULL OR p_category = 'arenda'
    UNION ALL
    SELECT 'clients_prodaja', id, type, date, created_at, completed, source, broker_id, archived_at FROM public.clients_prodaja
      WHERE p_category IS NULL OR p_category = 'pokupka'
  ), clients AS (
    SELECT c.*, COALESCE(public.crm_metric_time(date), created_at) AS contacted_at,
      COALESCE(completed,'') NOT IN ('Сделка завершена','Закрыт без сделки','Приостановлен','Заморожен','Заморожено') AS in_progress
    FROM client_rows c
    WHERE type IN ('Квартира','Квартиры','Дом','Дома','Земля','Помещение','Помещения')
  ), profile_labels AS (
    SELECT id, full_name, btrim(concat_ws(' ', first_name, last_name)) AS display_name,
      COALESCE(NULLIF(btrim(concat_ws(' ', first_name, last_name)),''),NULLIF(btrim(full_name),''),username,'Без имени') AS label
    FROM public.profiles
  ), profile_names AS (
    SELECT lower(regexp_replace(btrim(alias), '\s+', ' ', 'g')) AS name_key, min(id) AS id
    FROM profile_labels p CROSS JOIN LATERAL unnest(ARRAY[p.display_name, p.full_name]) alias
    WHERE NULLIF(btrim(alias),'') IS NOT NULL GROUP BY 1 HAVING count(DISTINCT id) = 1
  ), deal_rows AS (
    SELECT 'deals_kvartiry' AS tbl, id, category, completed, amount, commission, expenses, broker_id, broker, commission_split,
      client_table, client_id, rental_start_date, rental_end_date, rental_released_at, completion_date, created_at
    FROM public.deals_kvartiry
    UNION ALL SELECT 'deals_pomescheniya', id, category, completed, amount, commission, expenses, broker_id, broker, commission_split,
      client_table, client_id, rental_start_date, rental_end_date, rental_released_at, completion_date, created_at
    FROM public.deals_pomescheniya
    UNION ALL SELECT 'deals_zemlya', id, category, completed, amount, commission, expenses, broker_id, broker, commission_split,
      client_table, client_id, rental_start_date, rental_end_date, rental_released_at, completion_date, created_at
    FROM public.deals_zemlya
  ), deals AS (
    SELECT d.*, COALESCE(public.crm_metric_time(completion_date),created_at) AS closed_at,
      COALESCE(public.crm_catalog_direction(btrim(category)),
        CASE btrim(category) WHEN 'Аренда' THEN 'arenda' WHEN 'Продажа' THEN 'pokupka' END,
        CASE client_table WHEN 'clients_arenda' THEN 'arenda' WHEN 'clients_prodaja' THEN 'pokupka' END) AS direction
    FROM deal_rows d
  ), recorded AS (
    SELECT * FROM deals WHERE completed IN ('Сделка','Завершено')
      AND (p_category IS NULL OR direction = p_category)
  ), closed AS (
    SELECT * FROM recorded WHERE closed_at BETWEEN a AND b
  ), new_clients AS (
    SELECT c.*,
      EXISTS (SELECT 1 FROM closed d WHERE d.client_table = c.tbl AND d.client_id = c.id
        AND (d.closed_at AT TIME ZONE 'Asia/Almaty')::date >= (c.contacted_at AT TIME ZONE 'Asia/Almaty')::date) AS converted,
      NOT EXISTS (SELECT 1 FROM recorded d WHERE d.client_table = c.tbl AND d.client_id = c.id
        AND d.closed_at IS NOT NULL) AS without_linked_deal
    FROM clients c WHERE c.archived_at IS NULL AND c.contacted_at BETWEEN a AND b
  ), split_rows AS (
    SELECT d.tbl, d.id, d.direction, d.broker_id, d.broker, d.commission,
      NULLIF(btrim(p.participant ->> 'name'), '') AS participant_name,
      p.participant ->> 'kind' = 'external' AS external,
      CASE WHEN p.participant ->> 'amount' ~ '^-?\d+(\.\d+)?$' THEN (p.participant ->> 'amount')::numeric ELSE 0 END AS share
    FROM closed d LEFT JOIN LATERAL (
      SELECT participant
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.commission_split -> 'participants') = 'array'
        THEN d.commission_split -> 'participants' ELSE '[]'::jsonb END) participant
      WHERE NULLIF(btrim(participant ->> 'name'), '') IS NOT NULL
    ) p ON true
  ), resolved_credits AS (
    SELECT s.*, COALESCE(s.participant_name, NULLIF(btrim(s.broker), '')) AS saved_name,
      CASE WHEN s.external THEN NULL
           WHEN s.participant_name IS NULL OR lower(regexp_replace(s.participant_name, '\s+', ' ', 'g'))
              = lower(regexp_replace(btrim(s.broker), '\s+', ' ', 'g'))
             THEN COALESCE(assigned.id, matches.id)
           ELSE matches.id END AS profile_id
    FROM split_rows s
    LEFT JOIN profile_labels assigned ON assigned.id = s.broker_id
    LEFT JOIN profile_names matches ON matches.name_key =
      lower(regexp_replace(COALESCE(s.participant_name, btrim(s.broker)), '\s+', ' ', 'g'))
  ), deal_credits AS (
    SELECT r.tbl, r.id, r.direction,
      CASE WHEN r.profile_id IS NOT NULL THEN 'profile:' || r.profile_id
           WHEN r.saved_name IS NULL THEN 'unassigned'
           ELSE (CASE WHEN r.external THEN 'external:' ELSE 'legacy:' END)
             || lower(regexp_replace(r.saved_name, '\s+', ' ', 'g')) END AS person_key,
      COALESCE(p.label, CASE WHEN r.external THEN r.saved_name || ' (внешний)' ELSE r.saved_name END, 'Без брокера') AS label,
      CASE WHEN r.participant_name IS NULL THEN COALESCE(r.commission, 0) ELSE r.share END AS commission
    FROM resolved_credits r LEFT JOIN profile_labels p ON p.id = r.profile_id
  ), broker_categories AS (
    SELECT person_key, min(label) AS label,
      COALESCE(direction, '—') AS category,
      count(DISTINCT (tbl,id)) AS count, sum(commission) AS revenue
    FROM deal_credits GROUP BY person_key, 3
  ), object_events AS (
    SELECT e.* FROM public.crm_client_object_events e
    WHERE e.occurred_at BETWEEN a AND b AND (p_category IS NULL
      OR e.client_table = CASE p_category WHEN 'arenda' THEN 'clients_arenda' ELSE 'clients_prodaja' END)
  ), task_dates AS (
    SELECT t.*, public.crm_metric_time(t.due_date) +
      CASE WHEN btrim(t.due_date) ~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4})$'
        THEN interval '23 hours 59 minutes 59 seconds' ELSE interval '0' END AS due_at
    FROM public.tasks t
    WHERE p_category IS NULL OR t.client_table = CASE p_category WHEN 'arenda' THEN 'clients_arenda' ELSE 'clients_prodaja' END
      OR (t.entity_table = 'properties' AND EXISTS (SELECT 1 FROM public.properties p WHERE p.id::text = t.entity_id AND p.deal_type IN (p_category, 'both')))
      OR (t.entity_table = 'objects' AND EXISTS (SELECT 1 FROM public.objects o WHERE o.krisha_id::text = t.entity_id
        AND o.deal_type = CASE p_category WHEN 'arenda' THEN 'Аренда' ELSE 'Продажа' END))
      OR t.entity_table = CASE p_category WHEN 'arenda' THEN 'clients_arenda' ELSE 'clients_prodaja' END
      OR EXISTS (SELECT 1 FROM deals d WHERE d.tbl = t.entity_table AND d.id::text = t.entity_id
        AND d.direction = p_category)
  ), working_krisha_ids AS (
    SELECT o.krisha_id FROM public.objects o JOIN public.owners own ON own.id = o.crm_owner_id
      WHERE o.crm_owner_table = 'owners' AND own.status <> 'archived'
    UNION
    SELECT l.krisha_id FROM public.client_objects l
      JOIN clients c ON c.tbl = l.client_table AND c.id = l.client_id AND c.archived_at IS NULL AND c.in_progress
      WHERE l.krisha_id IS NOT NULL AND l.removed_at IS NULL AND l.status <> 'rejected'
    UNION
    SELECT CASE WHEN t.entity_id ~ '^[0-9]{1,16}$' AND t.entity_table = 'objects' THEN t.entity_id::bigint
      WHEN t.client_table = 'objects' THEN t.client_id END
    FROM task_dates t WHERE t.status NOT IN ('Завершено','Отменена') AND
      (t.entity_table = 'objects' OR t.client_table = 'objects')
  ), krisha_in_work AS (
    SELECT DISTINCT ON (o.krisha_id) o.krisha_id, o.prop_type, o.district
    FROM public.objects o JOIN working_krisha_ids w ON w.krisha_id = o.krisha_id
    WHERE o.is_active AND o.crm_deal_status = 'available' AND o.krisha_id > 0
      AND (p_category IS NULL OR o.deal_type = CASE p_category WHEN 'arenda' THEN 'Аренда' ELSE 'Продажа' END)
    ORDER BY o.krisha_id, o.id
  ), properties AS (
    SELECT COALESCE(NULLIF(property_type,''),'Не указан') AS kind, COALESCE(NULLIF(district,''),'Не указан') AS district, 'Наши объекты' AS source
    FROM public.properties WHERE status = 'Активно' AND (p_category IS NULL OR deal_type IN (p_category, 'both'))
    UNION ALL
    SELECT COALESCE(NULLIF(prop_type,''),'Не указан'), COALESCE(NULLIF(district,''),'Не указан'), 'Krisha.kz · В работе'
    FROM krisha_in_work
  ), rental_states AS (
    SELECT CASE WHEN rental_released_at IS NOT NULL OR rental_end_date < local_today THEN 'ended'
      WHEN rental_start_date IS NULL OR rental_end_date IS NULL THEN 'undated'
      WHEN rental_start_date > local_today THEN 'scheduled' ELSE 'active' END AS status
    FROM recorded WHERE direction = 'arenda'
  ), staff_events AS (
    SELECT 'profile:' || p.id AS person_key, p.label, count(*) AS clients, 0::bigint AS viewings,
      0::bigint AS deals, 0::numeric AS commission, 0::bigint AS overdue
      FROM new_clients c JOIN profile_labels p ON p.id = c.broker_id GROUP BY p.id, p.label
    UNION ALL
    SELECT 'profile:' || p.id, p.label, 0, count(*), 0, 0, 0
      FROM object_events e JOIN profile_labels p ON p.id = e.broker_id
      WHERE e.kind = 'viewed' GROUP BY p.id, p.label
    UNION ALL
    SELECT person_key, min(label), 0, 0, count(DISTINCT (tbl,id)), sum(commission), 0
      FROM deal_credits GROUP BY person_key
    UNION ALL
    SELECT 'profile:' || p.id, p.label, 0, 0, 0, 0, count(*)
      FROM task_dates t JOIN public.task_assignees assignee ON assignee.task_id = t.id
      JOIN profile_labels p ON p.id = assignee.assignee_id
      WHERE t.status NOT IN ('Завершено','Отменена') AND t.due_at < now() GROUP BY p.id, p.label
  )
  SELECT jsonb_build_object(
    'reportVersion', 2,
    'clients', (SELECT jsonb_build_object('new',count(*),
      'active',(SELECT count(*) FROM clients WHERE archived_at IS NULL AND in_progress),
      'unclassified',(SELECT count(*) FROM client_rows c WHERE c.archived_at IS NULL
        AND COALESCE(c.type,'') NOT IN ('Квартира','Квартиры','Дом','Дома','Земля','Помещение','Помещения')),
      'converted',count(*) FILTER (WHERE converted),
      'withoutLinkedDeal',count(*) FILTER (WHERE completed = 'Сделка завершена' AND without_linked_deal)) FROM new_clients),
    'sources', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC, x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(btrim(source),''),'Не указан') label,count(*) FROM new_clients GROUP BY 1 ORDER BY count(*) DESC LIMIT 30
    ) x),
    'funnel', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC, x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(completed,''),'Без статуса') label,count(*) FROM clients WHERE archived_at IS NULL GROUP BY 1
    ) x),
    'properties', (SELECT count(*) FROM properties),
    'propertySources', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT source.label, COALESCE(totals.count,0) AS count
      FROM (VALUES ('Наши объекты'), ('Krisha.kz · В работе')) source(label)
      LEFT JOIN (SELECT source, count(*) FROM properties GROUP BY source) totals ON totals.source = source.label
    ) x),
    'propertyTypes', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT kind label,count(*) FROM properties GROUP BY 1
    ) x),
    'districts', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT district label,count(*) FROM properties GROUP BY 1 ORDER BY count(*) DESC LIMIT 8
    ) x),
    'rentals', (SELECT jsonb_build_object('active',count(*) FILTER (WHERE status = 'active'),
      'scheduled',count(*) FILTER (WHERE status = 'scheduled'),
      'ended',count(*) FILTER (WHERE status = 'ended'),
      'undated',count(*) FILTER (WHERE status = 'undated')) FROM rental_states),
    'priceChanges', (SELECT jsonb_build_object('raised', count(*) FILTER (WHERE new_price > old_price),
      'lowered', count(*) FILTER (WHERE new_price < old_price)) FROM public.crm_object_price_events
      WHERE created_at BETWEEN a AND b AND (p_category IS NULL OR direction = p_category)),
    'tasks', (SELECT jsonb_build_object('done',count(*) FILTER (WHERE status = 'Завершено' AND completed_at BETWEEN a AND b),
      'overdue',count(*) FILTER (WHERE status NOT IN ('Завершено','Отменена') AND due_at < now()),
      'hours',avg(EXTRACT(epoch FROM (completed_at - created_at)) / 3600) FILTER (WHERE status = 'Завершено' AND completed_at BETWEEN a AND b AND completed_at >= created_at)) FROM task_dates),
    'workload', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(btrim(concat_ws(' ', p.first_name, p.last_name)),''),NULLIF(p.full_name,''),p.username,'Без имени') label,
        count(*), count(*) FILTER (WHERE t.due_at < now()) overdue
      FROM task_dates t JOIN public.task_assignees assignee ON assignee.task_id = t.id
      JOIN public.profiles p ON p.id = assignee.assignee_id WHERE t.status NOT IN ('Завершено','Отменена')
      GROUP BY p.id ORDER BY count(*) DESC LIMIT 12
    ) x),
    'staff', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.deals DESC,x.clients DESC,x.label),'[]') FROM (
      SELECT e.person_key AS id, min(e.label) label,
        sum(e.clients) clients, sum(e.viewings) viewings, sum(e.deals) deals, sum(e.commission) commission, sum(e.overdue) overdue
      FROM staff_events e GROUP BY e.person_key
    ) x),
    'brokerBreakdown', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.revenue DESC,x.broker),'[]') FROM (
      SELECT person_key AS "brokerKey", min(label) AS broker, sum(revenue) AS revenue, sum(count) AS count,
        jsonb_agg(jsonb_build_object('category',category,'revenue',revenue,'count',count) ORDER BY category) AS rows
      FROM broker_categories GROUP BY person_key
    ) x),
    'viewings', (SELECT jsonb_build_object('sent',count(*) FILTER (WHERE kind = 'sent'),
      'viewed',count(*) FILTER (WHERE kind = 'viewed'),
      'rejected',count(*) FILTER (WHERE kind = 'rejected')) FROM object_events),
    'undatedRejections', (SELECT count(*) FROM public.client_objects l JOIN clients c
      ON c.tbl = l.client_table AND c.id = l.client_id WHERE l.status = 'rejected' AND l.removed_at IS NULL AND c.archived_at IS NULL AND NOT EXISTS (
        SELECT 1 FROM public.crm_client_object_events e WHERE e.client_object_id = l.id AND e.kind = 'rejected'
      )),
    'reasons', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(btrim(rejection_reason),''),'Не указана') label,count(*) FROM object_events
        WHERE kind = 'rejected' GROUP BY 1 ORDER BY count(*) DESC LIMIT 8
    ) x),
    'finance', (SELECT jsonb_build_object('turnover',COALESCE(sum(amount),0),'commission',COALESCE(sum(commission),0),
      'deals', count(*), 'withExpenses',count(expenses),'expenses', sum(expenses),
      'profit',sum(COALESCE(commission,0) - expenses)) FROM closed)
  ) INTO result;
  RETURN result;
END;
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
