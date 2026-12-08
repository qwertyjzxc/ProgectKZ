-- Apply after supabase-owner-manual-object-details.sql and the other CRM migrations.
BEGIN;

ALTER TABLE public.properties
  ADD COLUMN IF NOT EXISTS area_unit text,
  ADD COLUMN IF NOT EXISTS origin_deal_table text,
  ADD COLUMN IF NOT EXISTS origin_deal_id bigint,
  ADD COLUMN IF NOT EXISTS crm_deal_status text NOT NULL DEFAULT 'available'
    CHECK (crm_deal_status IN ('available', 'rented', 'sold'));
CREATE UNIQUE INDEX IF NOT EXISTS properties_origin_deal_idx
  ON public.properties (origin_deal_table, origin_deal_id);
ALTER TABLE public.objects ADD COLUMN IF NOT EXISTS crm_deal_status text NOT NULL DEFAULT 'available'
  CHECK (crm_deal_status IN ('available', 'rented', 'sold'));

CREATE OR REPLACE FUNCTION public.crm_catalog_direction(raw text) RETURNS text
LANGUAGE sql IMMUTABLE SET search_path = public, pg_temp AS $$
  SELECT CASE lower(btrim(raw))
    WHEN 'arenda' THEN 'arenda' WHEN 'аренда' THEN 'arenda'
    WHEN 'prodaja' THEN 'pokupka' WHEN 'pokupka' THEN 'pokupka' WHEN 'продажа' THEN 'pokupka'
  END
$$;

-- Preserve the deal and its snapshot. Only an existing explicit reference is
-- sufficient to reuse a property: addresses alone do not identify a unit.
DO $migration$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['deals_kvartiry', 'deals_pomescheniya', 'deals_zemlya'] LOOP
    EXECUTE format($sql$
      WITH saved AS (
        SELECT DISTINCT ON (d.object_ref) d.object_ref,
          COALESCE(NULLIF(btrim(d.snapshot #>> '{object,rooms}'), ''), NULLIF(btrim(d.rooms), '')) AS rooms,
          COALESCE(NULLIF(btrim(d.snapshot #>> '{object,area}'), ''), NULLIF(btrim(d.area), '')) AS area,
          COALESCE(NULLIF(btrim(d.snapshot #>> '{object,area_unit}'), ''), NULLIF(btrim(d.area_unit), '')) AS area_unit,
          COALESCE(NULLIF(btrim(d.snapshot #>> '{object,district}'), ''), NULLIF(btrim(d.district), '')) AS district,
          COALESCE(NULLIF(btrim(d.snapshot #>> '{object,jk}'), ''), NULLIF(btrim(d.jk), '')) AS jk
        FROM public.%I d WHERE upper(d.object_source) = 'MANUAL' AND NULLIF(btrim(d.object_ref), '') IS NOT NULL
        ORDER BY d.object_ref, d.id
      )
      UPDATE public.properties p SET
        rooms = COALESCE(p.rooms, CASE WHEN saved.rooms ~ '^[0-9]{1,4}$' THEN saved.rooms::int END),
        area = COALESCE(p.area, CASE WHEN saved.area ~ '^[0-9]{1,12}([.,][0-9]{1,6})?$' THEN replace(saved.area, ',', '.')::numeric END),
        area_unit = COALESCE(NULLIF(p.area_unit, ''), saved.area_unit),
        district = COALESCE(NULLIF(p.district, ''), saved.district, ''),
        complex_name = COALESCE(NULLIF(p.complex_name, ''), saved.jk, '')
      FROM saved WHERE saved.object_ref = p.id::text
    $sql$, t);
    EXECUTE format($sql$
      UPDATE public.%I d SET object_source = 'INTERNAL' FROM public.properties p
      WHERE upper(d.object_source) = 'MANUAL' AND d.object_ref = p.id::text
    $sql$, t);
    EXECUTE format($sql$
      WITH legacy AS (
        SELECT d.*, snap.object, shared.direction,
          COALESCE(NULLIF(btrim(snap.object ->> 'address'), ''), NULLIF(btrim(d.address), '')) AS saved_address,
          COALESCE(NULLIF(btrim(snap.object ->> 'type'), ''), NULLIF(btrim(d.type), ''),
            CASE %2$L WHEN 'deals_kvartiry' THEN 'Квартира' WHEN 'deals_pomescheniya' THEN 'Помещение' ELSE 'Участок' END) AS saved_type,
          COALESCE(NULLIF(btrim(snap.object ->> 'rooms'), ''), NULLIF(btrim(d.rooms), '')) AS saved_rooms,
          COALESCE(NULLIF(btrim(snap.object ->> 'area'), ''), NULLIF(btrim(d.area), '')) AS saved_area
        FROM public.%1$I d
        CROSS JOIN LATERAL (SELECT d.snapshot -> 'object' AS object) snap
        CROSS JOIN LATERAL (SELECT COALESCE(public.crm_catalog_direction(d.category),
          CASE d.client_table WHEN 'clients_arenda' THEN 'arenda' WHEN 'clients_prodaja' THEN 'pokupka' END) AS direction) shared
        WHERE NULLIF(btrim(d.object_ref), '') IS NULL
          AND (NULLIF(btrim(d.object_source), '') IS NULL OR upper(d.object_source) = 'MANUAL')
          AND (upper(d.object_source) = 'MANUAL' OR COALESCE(
            NULLIF(btrim(snap.object ->> 'address'), ''), NULLIF(btrim(d.address), ''),
            NULLIF(btrim(snap.object ->> 'title'), ''), NULLIF(btrim(d.jk), ''),
            NULLIF(btrim(d.district), ''), NULLIF(btrim(d.area), ''), NULLIF(btrim(d.rooms), '')) IS NOT NULL)
      )
      INSERT INTO public.properties (origin_deal_table, origin_deal_id, title, address, property_type, price,
        rooms, area, area_unit, district, complex_name, description, status, broker_id, deal_type, crm_owner_table, crm_owner_id, created_at)
      SELECT %2$L, d.id, COALESCE(NULLIF(btrim(d.object ->> 'title'), ''), d.saved_address, 'Объект из сделки №' || d.id),
        COALESCE(d.saved_address, ''),
        CASE d.saved_type WHEN 'Квартиры' THEN 'Квартира' WHEN 'Помещения' THEN 'Помещение'
          WHEN 'Дома' THEN 'Дом' WHEN 'Земля' THEN 'Участок' ELSE d.saved_type END,
        COALESCE(CASE WHEN (d.object ->> 'listed_price') ~ '^[0-9]{1,18}([.][0-9]{1,4})?$'
          THEN (d.object ->> 'listed_price')::numeric END, d.amount, 0),
        CASE WHEN d.saved_rooms ~ '^[0-9]{1,4}$' THEN d.saved_rooms::int END,
        CASE WHEN d.saved_area ~ '^[0-9]{1,12}([.,][0-9]{1,6})?$' THEN replace(d.saved_area, ',', '.')::numeric END,
        COALESCE(NULLIF(btrim(d.object ->> 'area_unit'), ''), NULLIF(btrim(d.area_unit), '')),
        COALESCE(NULLIF(btrim(d.object ->> 'district'), ''), d.district, ''),
        COALESCE(NULLIF(btrim(d.object ->> 'jk'), ''), d.jk, ''),
        concat_ws(E'\n', 'Перенесено из сделки №' || d.id,
          CASE WHEN d.saved_rooms !~ '^[0-9]{1,4}$' THEN 'Комнаты: ' || d.saved_rooms END,
          CASE WHEN d.saved_area !~ '^[0-9]{1,12}([.,][0-9]{1,6})?$' THEN 'Площадь: ' || d.saved_area END),
        CASE WHEN d.completed IN ('Сделка', 'Завершено') THEN
          CASE d.direction WHEN 'arenda' THEN 'Сдано' WHEN 'pokupka' THEN 'Продано' ELSE 'Неактивно' END
          ELSE 'Активно' END,
        d.broker_id, COALESCE(d.direction, ''), CASE WHEN o.id IS NOT NULL THEN 'owners' END, o.id, COALESCE(d.created_at, now())
      FROM legacy d
      LEFT JOIN public.owners o ON (d.owner_table = 'owners' AND d.owner_id = o.id)
        OR (d.owner_table, d.owner_id) = (o.legacy_table, o.legacy_id)
      ON CONFLICT (origin_deal_table, origin_deal_id) DO NOTHING
    $sql$, t, t);
    EXECUTE format($sql$
      UPDATE public.%1$I d SET object_source = 'INTERNAL', object_ref = p.id::text
      FROM public.properties p
      WHERE p.origin_deal_table = %2$L AND p.origin_deal_id = d.id
        AND NULLIF(btrim(d.object_ref), '') IS NULL
    $sql$, t, t);
  END LOOP;
END;
$migration$;

UPDATE public.properties SET crm_deal_status = CASE status WHEN 'Сдано' THEN 'rented' ELSE 'sold' END
WHERE status IN ('Сдано', 'Продано') AND crm_deal_status IS DISTINCT FROM CASE status WHEN 'Сдано' THEN 'rented' ELSE 'sold' END;

CREATE OR REPLACE FUNCTION public.crm_property_deal_status() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  NEW.crm_deal_status := CASE NEW.status WHEN 'Активно' THEN 'available'
    WHEN 'Сдано' THEN 'rented' WHEN 'Продано' THEN 'sold' ELSE NEW.crm_deal_status END;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.crm_property_deal_status() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS crm_property_deal_status ON public.properties;
CREATE TRIGGER crm_property_deal_status BEFORE INSERT OR UPDATE OF status ON public.properties
  FOR EACH ROW EXECUTE FUNCTION public.crm_property_deal_status();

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
  RETURN object_row || jsonb_build_object('owner_name', owner_name);
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_mark_catalog_object(p_source text, p_ref text, p_category text)
RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF p_source = 'ours' THEN
    UPDATE public.properties SET deal_type = p_category,
      status = CASE WHEN p_category = 'arenda' THEN 'Сдано' ELSE 'Продано' END WHERE id = p_ref::uuid;
  ELSE
    UPDATE public.objects SET deal_type = CASE WHEN p_category = 'arenda' THEN 'Аренда' ELSE 'Продажа' END,
      crm_deal_status = CASE WHEN p_category = 'arenda' THEN 'rented' ELSE 'sold' END WHERE krisha_id = p_ref::bigint;
  END IF;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.crm_catalog_direction(text), public.crm_catalog_deal_object(text,text,text,boolean),
  public.crm_mark_catalog_object(text,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_catalog_direction(text), public.crm_catalog_deal_object(text,text,text,boolean),
  public.crm_mark_catalog_object(text,text,text) TO service_role;

CREATE OR REPLACE FUNCTION public.complete_client_deal(
  p_client_table text, p_client_id bigint, p_key uuid, p_actor uuid, p_own_krisha_profile bigint, p_input jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_client jsonb;
  v_object jsonb;
  v_source text := p_input #>> '{object,source}';
  v_ref text := p_input #>> '{object,id}';
  v_category text;
  v_table text;
  v_type text;
  v_owner_table text;
  v_owner_id bigint;
  v_owner_name text;
  v_broker_id bigint;
  v_broker text;
  v_actor_name text;
  v_deal_id bigint;
  v_date date;
  v_amount numeric := (p_input ->> 'amount')::numeric;
  v_commission numeric := (p_input ->> 'commission')::numeric;
  v_expenses numeric := (p_input ->> 'expenses')::numeric;
  v_deal jsonb;
  v_existing jsonb;
BEGIN
  IF p_client_table IS NULL OR p_client_table NOT IN ('clients_arenda', 'clients_prodaja') THEN
    RAISE EXCEPTION 'Укажите клиента';
  END IF;
  EXECUTE format('SELECT to_jsonb(c) FROM public.%I c WHERE id = $1 FOR UPDATE', p_client_table)
    INTO v_client USING p_client_id;
  IF v_client IS NULL THEN RAISE EXCEPTION 'Клиент не найден'; END IF;

  SELECT to_jsonb(previous_deal) INTO v_existing FROM (
    SELECT id, name, category, 'deals_kvartiry' AS "table" FROM public.deals_kvartiry
      WHERE completion_key = p_key AND client_table = p_client_table AND client_id = p_client_id
    UNION ALL
    SELECT id, name, category, 'deals_pomescheniya' FROM public.deals_pomescheniya
      WHERE completion_key = p_key AND client_table = p_client_table AND client_id = p_client_id
    UNION ALL
    SELECT id, name, category, 'deals_zemlya' FROM public.deals_zemlya
      WHERE completion_key = p_key AND client_table = p_client_table AND client_id = p_client_id
  ) previous_deal LIMIT 1;
  IF v_existing IS NOT NULL THEN RETURN v_existing || '{"replayed":true}'::jsonb; END IF;
  IF v_client ->> 'completed' = 'Сделка завершена' THEN RAISE EXCEPTION 'Сделка по этому клиенту уже завершена'; END IF;

  v_category := CASE p_client_table WHEN 'clients_prodaja' THEN 'pokupka' ELSE 'arenda' END;
  v_date := NULLIF(p_input ->> 'completion_date', '')::date;
  IF v_date IS NULL OR v_amount IS NULL OR v_amount <= 0 OR v_commission IS NULL OR v_commission < 0 THEN
    RAISE EXCEPTION 'Укажите дату завершения, сумму сделки и комиссию';
  END IF;
  IF v_expenses < 0 THEN RAISE EXCEPTION 'Проверьте сумму расходов'; END IF;

  v_object := public.crm_catalog_deal_object(v_source, v_ref, v_category, true);
  IF p_input ->> 'expected_owner_id' IS NOT NULL AND
      p_input ->> 'expected_owner_id' IS DISTINCT FROM v_object ->> 'crm_owner_id' THEN
    RAISE EXCEPTION 'Собственник объекта изменился. Выберите объект заново';
  END IF;

  v_type := COALESCE(NULLIF(v_object ->> 'property_type', ''), NULLIF(v_object ->> 'prop_type', ''), v_client ->> 'type');
  v_type := CASE v_type
    WHEN 'Квартиры' THEN 'Квартира' WHEN 'Дома' THEN 'Дом' WHEN 'Земля' THEN 'Участок'
    WHEN 'Помещения' THEN 'Помещение' ELSE v_type END;
  v_table := CASE v_type
    WHEN 'Квартира' THEN 'deals_kvartiry' WHEN 'Помещение' THEN 'deals_pomescheniya'
    WHEN 'Дом' THEN 'deals_zemlya' WHEN 'Участок' THEN 'deals_zemlya' END;
  IF v_table IS NULL THEN RAISE EXCEPTION 'Укажите тип недвижимости для сделки'; END IF;

  v_owner_table := 'owners';
  v_owner_id := (v_object ->> 'crm_owner_id')::bigint;
  v_owner_name := v_object ->> 'owner_name';

  SELECT id, COALESCE(NULLIF(btrim(concat_ws(' ', first_name, last_name)), ''), full_name)
    INTO v_broker_id, v_broker FROM public.profiles WHERE is_active AND id = (v_client ->> 'broker_id')::bigint;
  IF v_broker_id IS NULL THEN
    v_broker := COALESCE(v_client ->> 'broker', '');
    SELECT CASE WHEN count(*) = 1 THEN min(id) END INTO v_broker_id FROM public.profiles
      WHERE is_active AND COALESCE(NULLIF(btrim(concat_ws(' ', first_name, last_name)), ''), full_name) = NULLIF(v_broker, '');
  END IF;
  IF v_broker_id IS NULL THEN
    SELECT id, COALESCE(NULLIF(btrim(concat_ws(' ', first_name, last_name)), ''), full_name)
      INTO v_broker_id, v_broker FROM public.profiles WHERE is_active AND id = (p_input ->> 'broker_id')::bigint;
  END IF;
  IF v_broker_id IS NULL THEN RAISE EXCEPTION 'Выберите ответственного брокера'; END IF;

  PERFORM public.crm_mark_catalog_object(v_source, v_ref, v_category);
  v_source := CASE WHEN v_source = 'ours' THEN 'INTERNAL'
    WHEN (v_object ->> 'owner_id')::bigint = p_own_krisha_profile THEN 'KRISHA_OWN' ELSE 'KRISHA_MARKET' END;

  v_deal := (v_client - ARRAY['id', 'created_at', 'contract', 'documents', 'contract_kind', 'notes', 'contract_date', 'contract_status'])
    || (p_input - ARRAY['object', 'owner', 'expected_owner_id']) || jsonb_build_object(
      'name', COALESCE(NULLIF(v_client ->> 'name', ''), 'Сделка'), 'client', COALESCE(v_client ->> 'name', ''),
      'category', v_category, 'type', v_type, 'broker', v_broker, 'broker_id', v_broker_id,
      'address', COALESCE(v_object ->> 'address', ''), 'district', COALESCE(v_object ->> 'district', ''),
      'rooms', COALESCE(v_object ->> 'rooms', ''), 'area', COALESCE(v_object ->> 'area', ''),
      'jk', COALESCE(v_object ->> 'complex_name', ''), 'area_unit',
        CASE WHEN v_type <> 'Участок' THEN 'м²' ELSE COALESCE(NULLIF(v_object ->> 'area_unit', ''), 'сот') END,
      'completed', 'Сделка', 'stage', 'Сделка закрыта', 'date', COALESCE(NULLIF(v_client ->> 'date', ''), v_date::text),
      'people_count', COALESCE((v_client ->> 'people_count')::int, 1),
      'client_table', p_client_table, 'client_id', p_client_id, 'object_source', v_source, 'object_ref', v_ref,
      'owner_table', v_owner_table, 'owner_id', v_owner_id, 'owner_name', v_owner_name, 'completion_key', p_key
    );
  IF NULLIF(v_deal ->> 'contract_date', '') IS NOT NULL THEN PERFORM (v_deal ->> 'contract_date')::date; END IF;
  v_deal := v_deal || jsonb_build_object('snapshot', jsonb_build_object(
    'client_type', v_client ->> 'type', 'client', v_deal ->> 'client', 'broker', v_broker,
    'object', jsonb_build_object('title', v_object ->> 'title', 'address', v_deal ->> 'address',
      'type', v_type, 'rooms', v_deal ->> 'rooms', 'area', v_deal ->> 'area', 'area_unit', v_deal ->> 'area_unit',
      'district', v_deal ->> 'district', 'jk', v_deal ->> 'jk', 'listed_price', v_object -> 'price'),
    'owner', v_owner_name, 'completion_date', v_date, 'amount', v_amount, 'commission', v_commission,
    'expenses', v_expenses, 'commission_split', p_input -> 'commission_split', 'contract', p_input ->> 'contract',
    'contract_date', p_input ->> 'contract_date', 'contract_status', p_input ->> 'contract_status',
    'payment', p_input ->> 'payment', 'notes', p_input ->> 'notes',
    'documents', (p_input ->> 'documents')::jsonb
  ));
  EXECUTE format($sql$
    INSERT INTO public.%1$I (
      name, client, amount, commission, expenses, owner_name, stage, date, category, type, area, address, jk,
      contract, phone, district, rooms, furniture, rental_period, who_lives, people_count, notes,
      completed, broker, payment, plot_type, purpose, communications, area_unit, access, plot_shape,
      relief, documents, restrictions, completion_date, contract_date, contract_status, commission_split,
      client_table, client_id, object_source, object_ref, owner_table, owner_id, broker_id, completion_key, snapshot
    ) SELECT
      name, client, amount, commission, expenses, owner_name, stage, date, category, type, area, address, jk,
      contract, phone, district, rooms, furniture, rental_period, who_lives, people_count, notes,
      completed, broker, payment, plot_type, purpose, communications, area_unit, access, plot_shape,
      relief, documents, restrictions, completion_date, contract_date, contract_status, commission_split,
      client_table, client_id, object_source, object_ref, owner_table, owner_id, broker_id, completion_key, snapshot
    FROM jsonb_populate_record(NULL::public.%1$I, $1) RETURNING id
  $sql$, v_table) INTO v_deal_id USING v_deal;

  EXECUTE format('UPDATE public.%I SET completed = $2 WHERE id = $1', p_client_table)
    USING p_client_id, 'Сделка завершена';
  SELECT COALESCE(NULLIF(btrim(concat_ws(' ', first_name, last_name)), ''), full_name)
    INTO v_actor_name FROM public.profiles WHERE user_id = p_actor ORDER BY id LIMIT 1;
  INSERT INTO public.client_activity (client_table, client_id, client_name, action, message, actor_id, actor_name, changes)
    VALUES (p_client_table, p_client_id, v_deal ->> 'client', 'update',
      'Завершил сделку №' || v_deal_id || ' на сумму ' || v_amount || ' ₸', p_actor::text, COALESCE(v_actor_name, ''),
      jsonb_build_array(jsonb_build_object('field', 'completed', 'label', 'Статус',
        'oldValue', COALESCE(v_client ->> 'completed', ''), 'newValue', 'Сделка завершена'))),
    (v_table, v_deal_id, v_deal ->> 'name', 'create',
      'Завершил сделку №' || v_deal_id || ' на сумму ' || v_amount || ' ₸', p_actor::text, COALESCE(v_actor_name, ''), '[]'::jsonb);
  RETURN jsonb_build_object('id', v_deal_id, 'table', v_table, 'name', v_deal ->> 'name', 'category', v_category, 'replayed', false);
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.complete_client_deal(text, bigint, uuid, uuid, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_client_deal(text, bigint, uuid, uuid, bigint, jsonb) TO service_role;

-- Existing unfinished deals remain closable from the deals register.
CREATE OR REPLACE FUNCTION public.crm_finish_existing_deal() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  catalog_row jsonb;
  source text;
  direction text;
BEGIN
  IF NEW.completed IS NULL OR NEW.completed NOT IN ('Сделка', 'Завершено')
     OR OLD.completed IN ('Сделка', 'Завершено') THEN RETURN NEW; END IF;
  IF auth.uid() IS NOT NULL AND public.crm_user_role(auth.uid()) IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Завершать сделки может только администратор';
  END IF;
  direction := public.crm_catalog_direction(NEW.category);
  IF direction IS NULL THEN RAISE EXCEPTION 'Укажите направление сделки'; END IF;
  source := CASE NEW.object_source WHEN 'INTERNAL' THEN 'ours'
    WHEN 'KRISHA_OWN' THEN 'krisha' WHEN 'KRISHA_MARKET' THEN 'krisha' END;
  catalog_row := public.crm_catalog_deal_object(source, NEW.object_ref, direction, true);
  NEW.object_source := CASE WHEN source = 'ours' THEN 'INTERNAL'
    WHEN catalog_row ->> 'owner_id' = '10800559' THEN 'KRISHA_OWN' ELSE 'KRISHA_MARKET' END;
  NEW.owner_table := 'owners';
  NEW.owner_id := (catalog_row ->> 'crm_owner_id')::bigint;
  NEW.owner_name := catalog_row ->> 'owner_name';
  NEW.address := COALESCE(catalog_row ->> 'address', '');
  NEW.district := COALESCE(catalog_row ->> 'district', '');
  NEW.jk := COALESCE(catalog_row ->> 'complex_name', '');
  NEW.rooms := COALESCE(catalog_row ->> 'rooms', '');
  NEW.area := COALESCE(catalog_row ->> 'area', '');
  NEW.type := COALESCE(NULLIF(catalog_row ->> 'property_type', ''), NULLIF(catalog_row ->> 'prop_type', ''), NEW.type);
  IF (TG_TABLE_NAME = 'deals_kvartiry' AND NEW.type NOT IN ('Квартира', 'Квартиры'))
     OR (TG_TABLE_NAME = 'deals_pomescheniya' AND NEW.type NOT IN ('Помещение', 'Помещения'))
     OR (TG_TABLE_NAME = 'deals_zemlya' AND NEW.type NOT IN ('Дом', 'Дома', 'Участок', 'Земля')) THEN
    RAISE EXCEPTION 'Тип объекта не совпадает с типом сделки';
  END IF;
  NEW.area_unit := CASE WHEN NEW.type IN ('Участок', 'Земля')
    THEN COALESCE(NULLIF(catalog_row ->> 'area_unit', ''), 'сот') ELSE 'м²' END;
  NEW.snapshot := COALESCE(NEW.snapshot, '{}'::jsonb) || jsonb_build_object(
    'object', jsonb_build_object('title', catalog_row ->> 'title', 'address', NEW.address,
      'type', NEW.type, 'district', NEW.district, 'jk', NEW.jk, 'rooms', NEW.rooms,
      'area', NEW.area, 'area_unit', NEW.area_unit, 'listed_price', catalog_row -> 'price'),
    'owner', NEW.owner_name, 'completion_date', NEW.completion_date, 'amount', NEW.amount);
  PERFORM public.crm_mark_catalog_object(source, NEW.object_ref, direction);
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.crm_finish_existing_deal() FROM PUBLIC, anon, authenticated;
DO $triggers$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['deals_kvartiry', 'deals_pomescheniya', 'deals_zemlya'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS crm_finish_existing_deal ON public.%I', t);
    EXECUTE format('CREATE TRIGGER crm_finish_existing_deal BEFORE UPDATE OF completed ON public.%I
      FOR EACH ROW EXECUTE FUNCTION public.crm_finish_existing_deal()', t);
  END LOOP;
END;
$triggers$;

-- The caller may see only owners permitted by CRM access rules. Directional
-- status reflects all of an accessible owner's objects across both catalogues.
CREATE OR REPLACE FUNCTION public.list_catalog_owners(
  p_query text, p_kind text, p_status text, p_direction text, p_limit int, p_offset int, p_owner_id bigint DEFAULT NULL
)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT to_jsonb(o) || jsonb_build_object('rental_status', state.rental, 'sale_status', state.sale)
  FROM public.owners o
  CROSS JOIN LATERAL (
    SELECT CASE WHEN count(*) FILTER (WHERE direction = 'arenda') = 0 THEN NULL
                WHEN bool_or(available) FILTER (WHERE direction = 'arenda') THEN 'active' ELSE 'paused' END AS rental,
           CASE WHEN count(*) FILTER (WHERE direction = 'pokupka') = 0 THEN NULL
                WHEN bool_or(available) FILTER (WHERE direction = 'pokupka') THEN 'active' ELSE 'completed' END AS sale,
           bool_or(kind = p_kind) AS matches_kind
    FROM (
      SELECT CASE p.crm_deal_status WHEN 'rented' THEN 'arenda' WHEN 'sold' THEN 'pokupka'
        ELSE public.crm_catalog_direction(p.deal_type) END AS direction,
        p.status = 'Активно' AS available, p.property_type AS kind
      FROM public.properties p WHERE p.crm_owner_table = 'owners' AND p.crm_owner_id = o.id
        AND (p.status = 'Активно' OR p.crm_deal_status IN ('rented', 'sold'))
      UNION ALL
      SELECT public.crm_catalog_direction(k.deal_type), k.crm_deal_status = 'available' AND k.is_active, k.prop_type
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

REVOKE EXECUTE ON FUNCTION public.list_catalog_owners(text,text,text,text,int,int,bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_catalog_owners(text,text,text,text,int,int,bigint) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
