-- Apply after catalogue, rental, and analytics migrations.
BEGIN;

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

  IF NOT COALESCE((p_input ->> 'batch_intermediate')::boolean, false) THEN
    EXECUTE format('UPDATE public.%I SET completed = $2 WHERE id = $1', p_client_table)
      USING p_client_id, 'Сделка завершена';
  END IF;
  SELECT COALESCE(NULLIF(btrim(concat_ws(' ', first_name, last_name)), ''), full_name)
    INTO v_actor_name FROM public.profiles WHERE user_id = p_actor ORDER BY id LIMIT 1;
  INSERT INTO public.client_activity (client_table, client_id, client_name, action, message, actor_id, actor_name, changes)
    VALUES (p_client_table, p_client_id, v_deal ->> 'client', 'update',
      'Завершил сделку №' || v_deal_id || ' на сумму ' || v_amount || ' ₸', p_actor::text, COALESCE(v_actor_name, ''),
      CASE WHEN COALESCE((p_input ->> 'batch_intermediate')::boolean, false) THEN '[]'::jsonb ELSE jsonb_build_array(jsonb_build_object('field', 'completed', 'label', 'Статус',
        'oldValue', COALESCE(v_client ->> 'completed', ''), 'newValue', 'Сделка завершена')) END),
    (v_table, v_deal_id, v_deal ->> 'name', 'create',
      'Завершил сделку №' || v_deal_id || ' на сумму ' || v_amount || ' ₸', p_actor::text, COALESCE(v_actor_name, ''), '[]'::jsonb);
  RETURN jsonb_build_object('id', v_deal_id, 'table', v_table, 'name', v_deal ->> 'name', 'category', v_category, 'replayed', false);
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.complete_client_deal(text, bigint, uuid, uuid, bigint, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.complete_client_deal(text, bigint, uuid, uuid, bigint, jsonb) TO service_role;

-- One transaction, individual journal rows and rental periods per property.
CREATE OR REPLACE FUNCTION public.crm_complete_client_deals(
  p_client_table text, p_client_id bigint, p_actor uuid, p_own_krisha_profile bigint, p_items jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  item jsonb;
  position int := 0;
  total int;
  results jsonb := '[]'::jsonb;
  result jsonb;
  replayed_count int := 0;
BEGIN
  IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Выберите объекты сделки'; END IF;
  total := jsonb_array_length(p_items);
  IF total < 1 OR total > 20 THEN RAISE EXCEPTION 'Выберите от 1 до 20 объектов'; END IF;
  IF (SELECT count(DISTINCT (entry #>> '{input,object,source}', entry #>> '{input,object,id}')) FROM jsonb_array_elements(p_items) entry) <> total
     OR (SELECT count(DISTINCT entry ->> 'key') FROM jsonb_array_elements(p_items) entry) <> total THEN
    RAISE EXCEPTION 'Объекты сделки должны быть разными';
  END IF;
  FOR item IN SELECT value FROM jsonb_array_elements(p_items)
  LOOP
    position := position + 1;
    result := public.crm_complete_deal_with_rental(p_client_table, p_client_id,
      (item ->> 'key')::uuid, p_actor, p_own_krisha_profile,
      (item -> 'input') || jsonb_build_object('batch_intermediate', position < total));
    IF (result ->> 'replayed')::boolean THEN replayed_count := replayed_count + 1; END IF;
    results := results || jsonb_build_array(result);
  END LOOP;
  IF replayed_count > 0 AND replayed_count <> total THEN
    RAISE EXCEPTION 'Состав ранее оформленной операции изменился. Откройте карточку клиента заново';
  END IF;
  RETURN jsonb_build_object('deals', results, 'replayed', replayed_count = total);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.crm_complete_client_deals(text,bigint,uuid,bigint,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_complete_client_deals(text,bigint,uuid,bigint,jsonb) TO service_role;
CREATE OR REPLACE FUNCTION public.list_catalog_owners_sorted(
  p_query text, p_kind text, p_status text, p_direction text, p_limit int, p_offset int, p_owner_id bigint, p_sort text, p_broker_id bigint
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

REVOKE EXECUTE ON FUNCTION public.list_catalog_owners_sorted(text,text,text,text,int,int,bigint,text,bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_catalog_owners_sorted(text,text,text,text,int,int,bigint,text,bigint) TO authenticated;

NOTIFY pgrst, 'reload schema';
COMMIT;
