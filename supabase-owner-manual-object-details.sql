-- Применить после supabase-crm-upgrade.sql перед выкладкой. Можно выполнить повторно.
BEGIN;

ALTER TABLE public.owners ADD COLUMN IF NOT EXISTS object_details jsonb
  CHECK (object_details IS NULL OR jsonb_typeof(object_details) = 'object');

-- Восстанавливаем сведения по исходной таблице и ID, которые сохранились при переносе.
-- Текущие значения имеют приоритет, в том числе намеренно очищенные поля.
WITH legacy_rows AS (
  SELECT 'owners_kvartiry' AS table_name, id, to_jsonb(o) AS fields FROM public.owners_kvartiry o
  UNION ALL
  SELECT 'owners_doma', id, to_jsonb(o) FROM public.owners_doma o
  UNION ALL
  SELECT 'owners_pomescheniya', id, to_jsonb(o) FROM public.owners_pomescheniya o
  UNION ALL
  SELECT 'owners_zemlya', id, to_jsonb(o) FROM public.owners_zemlya o
), restored AS (
  SELECT o.id, jsonb_build_object('type', CASE o.legacy_table
    WHEN 'owners_kvartiry' THEN 'Квартира' WHEN 'owners_doma' THEN 'Дом'
    WHEN 'owners_pomescheniya' THEN 'Помещение' WHEN 'owners_zemlya' THEN 'Участок' END)
    || details.fields AS fields
  FROM public.owners o
  LEFT JOIN legacy_rows src ON (src.table_name, src.id) = (o.legacy_table, o.legacy_id)
  CROSS JOIN LATERAL (
    SELECT COALESCE(jsonb_object_agg(field, value), '{}'::jsonb) AS fields
    FROM (
      SELECT field, COALESCE(NULLIF(btrim(o.legacy_data ->> field), ''),
                            NULLIF(btrim(src.fields ->> field), '')) AS value
      FROM unnest(ARRAY[
        'address', 'district', 'jk', 'rooms', 'area', 'house_area', 'land_area', 'area_unit', 'price',
        'premise_type', 'location_line', 'finishing', 'condition', 'contract_type', 'contract_kind', 'date'
      ]) AS field
    ) legacy_values
    WHERE value IS NOT NULL
  ) details
  WHERE o.legacy_table IN ('owners_kvartiry', 'owners_doma', 'owners_pomescheniya', 'owners_zemlya')
    AND (src.id IS NOT NULL OR o.legacy_data IS NOT NULL)
)
UPDATE public.owners o
SET object_details = restored.fields || COALESCE(o.object_details, '{}'::jsonb)
FROM restored
WHERE o.id = restored.id
  AND o.object_details IS DISTINCT FROM (restored.fields || COALESCE(o.object_details, '{}'::jsonb));

CREATE OR REPLACE FUNCTION public.list_crm_owners(p_query text, p_kind text, p_status text, p_limit int, p_offset int)
RETURNS SETOF public.owners
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT o.* FROM public.owners o
  WHERE (NULLIF(p_status, '') IS NULL OR o.status = p_status)
    AND (NULLIF(p_query, '') IS NULL OR o.name ILIKE '%' || p_query || '%' OR o.phone ILIKE '%' || p_query || '%'
      OR COALESCE(o.object_details ->> 'address', o.legacy_data ->> 'address') ILIKE '%' || p_query || '%')
    AND (NULLIF(p_kind, '') IS NULL OR COALESCE(o.object_details ->> 'type', CASE o.legacy_table
      WHEN 'owners_kvartiry' THEN 'Квартира' WHEN 'owners_doma' THEN 'Дом'
      WHEN 'owners_pomescheniya' THEN 'Помещение' WHEN 'owners_zemlya' THEN 'Участок' END) = p_kind
    OR EXISTS (
      SELECT 1 FROM public.properties p WHERE p.crm_owner_table = 'owners' AND p.crm_owner_id = o.id
        AND p.status = 'Активно' AND p.property_type = p_kind
    ) OR EXISTS (
      SELECT 1 FROM public.objects k WHERE k.crm_owner_table = 'owners' AND k.crm_owner_id = o.id
        AND k.is_active AND k.prop_type = p_kind
    ))
  ORDER BY o.created_at DESC, o.id DESC
  LIMIT least(greatest(p_limit, 1), 200) OFFSET greatest(p_offset, 0)
$$;

REVOKE EXECUTE ON FUNCTION public.list_crm_owners(text,text,text,int,int) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.list_crm_owners(text,text,text,int,int) TO authenticated, service_role;

-- Ручное описание в сделке хранится в самой сделке и её снимке.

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
  v_address text;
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

  IF v_source = 'ours' AND v_ref ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
    SELECT to_jsonb(o) INTO v_object FROM public.properties o WHERE id = v_ref::uuid FOR UPDATE;
  ELSIF v_source = 'krisha' AND v_ref ~ '^[0-9]{1,15}$' THEN
    SELECT to_jsonb(o) INTO v_object FROM public.objects o WHERE krisha_id = v_ref::bigint ORDER BY id LIMIT 1 FOR UPDATE;
    IF (v_object ->> 'deal_type') IN ('Аренда', 'Продажа') AND
       (v_object ->> 'deal_type' = 'Аренда') <> (v_category = 'arenda') THEN
      RAISE EXCEPTION 'Направление объявления не совпадает с направлением клиента';
    END IF;
  ELSIF v_source = 'manual' THEN
    v_address := NULLIF(btrim(p_input #>> '{object,address}'), '');
    v_type := p_input #>> '{object,type}';
    IF v_type IS NULL OR v_type NOT IN ('Квартира', 'Помещение', 'Дом', 'Участок') THEN
      RAISE EXCEPTION 'Укажите тип недвижимости для сделки';
    END IF;
    v_ref := NULL;
    v_object := jsonb_build_object(
      'address', v_address, 'title', v_address, 'property_type', v_type,
      'district', p_input #>> '{object,district}', 'complex_name', p_input #>> '{object,jk}',
      'rooms', p_input #>> '{object,rooms}', 'area', p_input #>> '{object,area}',
      'area_unit', p_input #>> '{object,area_unit}'
    );
  END IF;
  IF v_object IS NULL THEN RAISE EXCEPTION 'Выберите существующий объект или укажите адрес вручную'; END IF;

  v_type := COALESCE(NULLIF(v_object ->> 'property_type', ''), NULLIF(v_object ->> 'prop_type', ''), v_client ->> 'type');
  v_type := CASE v_type
    WHEN 'Квартиры' THEN 'Квартира' WHEN 'Дома' THEN 'Дом' WHEN 'Земля' THEN 'Участок'
    WHEN 'Помещения' THEN 'Помещение' ELSE v_type END;
  v_table := CASE v_type
    WHEN 'Квартира' THEN 'deals_kvartiry' WHEN 'Помещение' THEN 'deals_pomescheniya'
    WHEN 'Дом' THEN 'deals_zemlya' WHEN 'Участок' THEN 'deals_zemlya' END;
  IF v_table IS NULL THEN RAISE EXCEPTION 'Укажите тип недвижимости для сделки'; END IF;

  v_owner_table := COALESCE(v_object ->> 'crm_owner_table', p_input #>> '{owner,table}');
  IF v_object ->> 'crm_owner_id' IS NOT NULL AND p_input #>> '{owner,id}' IS NOT NULL AND
     ((v_object ->> 'crm_owner_table', v_object ->> 'crm_owner_id') IS DISTINCT FROM
      (p_input #>> '{owner,table}', p_input #>> '{owner,id}')) THEN
    RAISE EXCEPTION 'У объекта уже есть связанный собственник. Сбросьте выбор, чтобы использовать его карточку';
  END IF;
  IF v_owner_table IS NOT NULL THEN
    IF v_owner_table NOT IN ('owners', 'owners_kvartiry', 'owners_pomescheniya', 'owners_doma', 'owners_zemlya') THEN
      RAISE EXCEPTION 'Выберите собственника из базы';
    END IF;
    v_owner_id := COALESCE(v_object ->> 'crm_owner_id', p_input #>> '{owner,id}')::bigint;
    EXECUTE format('SELECT name FROM public.%I WHERE id = $1', v_owner_table) INTO v_owner_name USING v_owner_id;
    IF v_owner_name IS NULL THEN RAISE EXCEPTION 'Карточка собственника не найдена'; END IF;
  END IF;
  v_owner_name := COALESCE(v_owner_name, p_input ->> 'owner_name', '');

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

  IF v_source IN ('ours', 'krisha') AND v_owner_id IS NOT NULL AND v_object ->> 'crm_owner_id' IS NULL THEN
    IF v_source = 'ours' THEN
      UPDATE public.properties SET crm_owner_table = v_owner_table, crm_owner_id = v_owner_id WHERE id = v_ref::uuid;
    ELSE
      UPDATE public.objects SET crm_owner_table = v_owner_table, crm_owner_id = v_owner_id WHERE id = (v_object ->> 'id')::bigint;
    END IF;
  END IF;
  v_source := CASE WHEN v_source = 'manual' THEN 'MANUAL' WHEN v_source = 'ours' THEN 'INTERNAL'
    WHEN (v_object ->> 'owner_id')::bigint = p_own_krisha_profile THEN 'KRISHA_OWN' ELSE 'KRISHA_MARKET' END;

  v_deal := (v_client - ARRAY['id', 'created_at', 'contract', 'documents', 'contract_kind', 'notes', 'contract_date', 'contract_status'])
    || (p_input - ARRAY['object', 'owner']) || jsonb_build_object(
      'name', COALESCE(NULLIF(v_client ->> 'name', ''), 'Сделка'), 'client', COALESCE(v_client ->> 'name', ''),
      'category', v_category, 'type', v_type, 'broker', v_broker, 'broker_id', v_broker_id,
      'address', COALESCE(v_object ->> 'address', ''), 'district', COALESCE(v_object ->> 'district', ''),
      'rooms', COALESCE(v_object ->> 'rooms', ''), 'area', COALESCE(v_object ->> 'area', ''),
      'jk', COALESCE(v_object ->> 'complex_name', ''), 'area_unit',
        CASE WHEN v_type <> 'Участок' THEN 'м²' WHEN v_object ->> 'area_unit' = 'га' THEN 'га' ELSE 'сот' END,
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
NOTIFY pgrst, 'reload schema';
COMMIT;
