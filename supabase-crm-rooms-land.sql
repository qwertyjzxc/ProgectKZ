BEGIN;

ALTER TABLE public.properties
  ADD COLUMN IF NOT EXISTS plot_shape text,
  ADD COLUMN IF NOT EXISTS relief text,
  ADD COLUMN IF NOT EXISTS restrictions text;

-- A match is any overlap with the requested room counts, including old ranges.
CREATE OR REPLACE FUNCTION public.crm_room_match(raw_value text, wanted text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT EXISTS (
    SELECT 1
    FROM regexp_split_to_table(wanted, '[[:space:]]*,[[:space:]]*') AS choice(room)
    CROSS JOIN regexp_matches(coalesce(raw_value,''), '([0-9]+)(?:[[:space:]]*[-–—][[:space:]]*([0-9]+))?', 'g') AS hits(parts)
    WHERE CASE
      WHEN room = '5+' THEN greatest(parts[1]::numeric,parts[2]::numeric) >= 5
      WHEN room ~ '^[1-4]$' THEN room::int BETWEEN parts[1]::numeric AND coalesce(parts[2],parts[1])::numeric
      ELSE false END
  );
$$;

CREATE OR REPLACE FUNCTION public.crm_clients_page_v3(
  p_user uuid,
  p_table text,
  p_limit int DEFAULT 50,
  p_offset int DEFAULT 0,
  p_types text DEFAULT NULL,
  p_completed text DEFAULT NULL,
  p_active_only boolean DEFAULT TRUE,
  p_words text[] DEFAULT NULL,
  p_name_words text[] DEFAULT NULL,
  p_district text DEFAULT NULL,
  p_broker text DEFAULT NULL,
  p_jk text DEFAULT NULL,
  p_rooms text DEFAULT NULL,
  p_address_words text[] DEFAULT NULL,
  p_amount_min numeric DEFAULT NULL,
  p_amount_max numeric DEFAULT NULL,
  p_area_min numeric DEFAULT NULL,
  p_area_max numeric DEFAULT NULL,
  p_date_from text DEFAULT NULL,
  p_date_to text DEFAULT NULL,
  p_exclude_status text DEFAULT NULL,
  p_no_status boolean DEFAULT FALSE,
  p_date_order text DEFAULT 'created',
  p_archive_only boolean DEFAULT FALSE
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_where_type text := 'TRUE';
  v_where_full text := 'TRUE';
  v_where_facet text := 'TRUE';
  v_w text;
  v_total bigint := 0;
  v_total_facet bigint := 0;
  v_by_type json := '{}'::json;
  v_by_status json := '{}'::json;
  v_by_facet json := '{}'::json;
  v_rows json := '[]'::json;
  v_area text;
  v_rooms text;
  v_order text := 'created_at DESC, id DESC';
BEGIN
  IF p_table IS NULL OR p_table NOT IN ('clients_arenda', 'clients_prodaja') THEN
    RAISE EXCEPTION 'bad table';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 THEN p_limit := 50; END IF;
  IF p_limit > 500 THEN p_limit := 500; END IF;
  IF p_offset IS NULL OR p_offset < 0 THEN p_offset := 0; END IF;

  -- scope типа
  IF p_types IS NOT NULL AND p_types <> '' THEN
    v_where_type := 'type = ANY (string_to_array(' || quote_literal(p_types) || ', '',''))';
  END IF;
  v_where_type := v_where_type || format(' AND public.crm_has_record_access(%L::uuid, %L, id::text)', p_user, p_table);
  IF p_archive_only THEN
    v_where_type := v_where_type || ' AND archived_at IS NOT NULL';
  ELSIF p_active_only THEN
    v_where_type := v_where_type || ' AND archived_at IS NULL';
  END IF;
  v_where_full := v_where_type;
  v_where_facet := v_where_type;

  -- статус (runtime-параметры, без хардкода кириллицы)
  IF p_no_status THEN
    v_where_full := v_where_full || ' AND (completed IS NULL OR completed = '''')';
  ELSIF p_completed IS NOT NULL AND p_completed <> '' THEN
    v_where_full := v_where_full || ' AND public.crm_client_funnel_status(completed) = ' || quote_literal(p_completed);
  ELSIF NOT p_archive_only AND p_active_only AND p_exclude_status IS NOT NULL AND p_exclude_status <> '' THEN
    v_where_full := v_where_full || format(
      ' AND (completed NOT IN (%L, %L) OR completed IS NULL)',
      p_exclude_status, 'Закрыт без сделки'
    );
  END IF;

  -- точные совпадения → фасетный scope. Район/ЖК: мультивыбор строкой через
  -- запятую, поэтому равенство сменилось на вхождение.
  IF p_district IS NOT NULL AND p_district <> '' THEN
    v_where_full := v_where_full || ' AND district ILIKE ''%'' || ' || quote_literal(p_district) || ' || ''%''';
    v_where_facet := v_where_facet || ' AND district ILIKE ''%'' || ' || quote_literal(p_district) || ' || ''%''';
  END IF;
  IF p_broker IS NOT NULL AND p_broker <> '' THEN
    v_where_full := v_where_full || ' AND broker = ' || quote_literal(p_broker);
    v_where_facet := v_where_facet || ' AND broker = ' || quote_literal(p_broker);
  END IF;
  IF p_jk IS NOT NULL AND p_jk <> '' THEN
    v_where_full := v_where_full || ' AND jk ILIKE ''%'' || ' || quote_literal(p_jk) || ' || ''%''';
    v_where_facet := v_where_facet || ' AND jk ILIKE ''%'' || ' || quote_literal(p_jk) || ' || ''%''';
  END IF;
  IF p_rooms IS NOT NULL AND p_rooms <> '' THEN
    v_rooms := format('public.crm_room_match(rooms,%L)', p_rooms);
    v_where_full := v_where_full || ' AND ' || v_rooms;
    v_where_facet := v_where_facet || ' AND ' || v_rooms;
  END IF;

  -- слова: каждое — в любом из полей (AND между словами)
  IF p_words IS NOT NULL THEN
    FOREACH v_w IN ARRAY p_words LOOP
      IF v_w <> '' THEN
        v_where_full := v_where_full ||
          ' AND (name ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%''' ||
          ' OR phone ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%''' ||
          ' OR district ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%''' ||
          ' OR address ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%''' ||
          ' OR jk ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%''' ||
          ' OR broker ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%'')';
        v_where_facet := v_where_facet ||
          ' AND (name ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%''' ||
          ' OR phone ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%''' ||
          ' OR district ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%''' ||
          ' OR address ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%''' ||
          ' OR jk ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%''' ||
          ' OR broker ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%'')';
      END IF;
    END LOOP;
  END IF;
  IF p_name_words IS NOT NULL THEN
    FOREACH v_w IN ARRAY p_name_words LOOP
      IF v_w <> '' THEN
        v_where_full := v_where_full || ' AND name ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%''';
        v_where_facet := v_where_facet || ' AND name ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%''';
      END IF;
    END LOOP;
  END IF;
  IF p_address_words IS NOT NULL THEN
    FOREACH v_w IN ARRAY p_address_words LOOP
      IF v_w <> '' THEN
        v_where_full := v_where_full || ' AND address ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%''';
        v_where_facet := v_where_facet || ' AND address ILIKE ''%'' || ' || quote_literal(v_w) || ' || ''%''';
      END IF;
    END LOOP;
  END IF;

  -- бюджет: пересечение диапазонов
  IF p_amount_min IS NOT NULL THEN
    v_where_full := v_where_full || ' AND amount >= ' || p_amount_min::text;
    v_where_facet := v_where_facet || ' AND amount >= ' || p_amount_min::text;
  END IF;
  IF p_amount_max IS NOT NULL THEN
    v_where_full := v_where_full || ' AND COALESCE(amount_min, amount) <= ' || p_amount_max::text;
    v_where_facet := v_where_facet || ' AND COALESCE(amount_min, amount) <= ' || p_amount_max::text;
  END IF;

  -- площадь: числовой диапазон area_min/area_max; фолбэк — старое текстовое
  -- area с чисто численным значением. Клиент без площади под фильтр не попадает.
  IF p_area_min IS NOT NULL THEN
    v_area := 'COALESCE(area_max, CASE WHEN area ~ ''^[0-9]+(\.[0-9]+)?$'' THEN area::numeric END)';
    v_where_full := v_where_full || ' AND ' || v_area || ' >= ' || p_area_min::text;
    v_where_facet := v_where_facet || ' AND ' || v_area || ' >= ' || p_area_min::text;
  END IF;
  IF p_area_max IS NOT NULL THEN
    v_area := 'COALESCE(area_min, CASE WHEN area ~ ''^[0-9]+(\.[0-9]+)?$'' THEN area::numeric END)';
    v_where_full := v_where_full || ' AND ' || v_area || ' <= ' || p_area_max::text;
    v_where_facet := v_where_facet || ' AND ' || v_area || ' <= ' || p_area_max::text;
  END IF;

  -- даты: текст DD.MM.YYYY
  IF p_date_from IS NOT NULL AND p_date_from ~ '^\d{2}\.\d{2}\.\d{4}$' THEN
    v_where_full := v_where_full ||
      ' AND date ~ ''^\d{2}\.\d{2}\.\d{4}$'' AND to_date(date, ''DD.MM.YYYY'') >= to_date(' ||
      quote_literal(p_date_from) || ', ''DD.MM.YYYY'')';
    v_where_facet := v_where_facet ||
      ' AND date ~ ''^\d{2}\.\d{2}\.\d{4}$'' AND to_date(date, ''DD.MM.YYYY'') >= to_date(' ||
      quote_literal(p_date_from) || ', ''DD.MM.YYYY'')';
  END IF;
  IF p_date_to IS NOT NULL AND p_date_to ~ '^\d{2}\.\d{2}\.\d{4}$' THEN
    v_where_full := v_where_full ||
      ' AND date ~ ''^\d{2}\.\d{2}\.\d{4}$'' AND to_date(date, ''DD.MM.YYYY'') <= to_date(' ||
      quote_literal(p_date_to) || ', ''DD.MM.YYYY'')';
    v_where_facet := v_where_facet ||
      ' AND date ~ ''^\d{2}\.\d{2}\.\d{4}$'' AND to_date(date, ''DD.MM.YYYY'') <= to_date(' ||
      quote_literal(p_date_to) || ', ''DD.MM.YYYY'')';
  END IF;

  EXECUTE format(
    'SELECT COALESCE(SUM(c), 0), COALESCE(json_object_agg(s, c), ''{}''::json) FROM (SELECT COALESCE(public.crm_client_funnel_status(completed), '''') AS s, count(*) AS c FROM %I WHERE %s GROUP BY 1) t',
    p_table, v_where_type
  ) INTO v_total, v_by_type;

  EXECUTE format(
    'SELECT count(*) FROM %I WHERE %s',
    p_table, v_where_facet
  ) INTO v_total_facet;

  EXECUTE format(
    'SELECT COALESCE(json_object_agg(s, c), ''{}''::json) FROM (SELECT COALESCE(public.crm_client_funnel_status(completed), '''') AS s, count(*) AS c FROM %I WHERE %s GROUP BY 1) t',
    p_table, v_where_full
  ) INTO v_by_status;

  EXECUTE format(
    'SELECT COALESCE(json_object_agg(s, c), ''{}''::json) FROM (SELECT COALESCE(public.crm_client_funnel_status(completed), '''') AS s, count(*) AS c FROM %I WHERE %s GROUP BY 1) t',
    p_table, v_where_facet
  ) INTO v_by_facet;

  IF p_date_order IN ('asc', 'desc') THEN
    v_order := format(
      $order$CASE
        WHEN date ~ '^[0-9]{2}\.[0-9]{2}\.[0-9]{4}$' THEN substring(date, 7, 4) || '-' || substring(date, 4, 2) || '-' || substring(date, 1, 2)
        WHEN date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}' THEN left(date, 10)
        ELSE NULL END %s NULLS LAST, created_at DESC, id DESC$order$,
      CASE WHEN p_date_order = 'asc' THEN 'ASC' ELSE 'DESC' END
    );
  END IF;

  EXECUTE format(
    'SELECT COALESCE(json_agg(t ORDER BY %s), ''[]''::json) FROM (SELECT * FROM %I WHERE %s ORDER BY %s LIMIT %s OFFSET %s) t',
    v_order, p_table, v_where_full, v_order, p_limit, p_offset
  ) INTO v_rows;

  RETURN json_build_object('rows', v_rows, 'total', v_total, 'totalAll', v_total_facet, 'byType', v_by_type, 'byStatus', v_by_status, 'byStatusAll', v_by_facet);
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.crm_clients_page_v3(uuid,text,int,int,text,text,boolean,text[],text[],text,text,text,text,text[],numeric,numeric,numeric,numeric,text,text,text,boolean,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_clients_page_v3(uuid,text,int,int,text,text,boolean,text[],text[],text,text,text,text,text[],numeric,numeric,numeric,numeric,text,text,text,boolean,text,boolean) TO service_role;

CREATE OR REPLACE FUNCTION public.crm_clients_page_v2(
  p_user uuid,
  p_table text,
  p_limit int DEFAULT 50,
  p_offset int DEFAULT 0,
  p_types text DEFAULT NULL,
  p_completed text DEFAULT NULL,
  p_active_only boolean DEFAULT TRUE,
  p_words text[] DEFAULT NULL,
  p_name_words text[] DEFAULT NULL,
  p_district text DEFAULT NULL,
  p_broker text DEFAULT NULL,
  p_jk text DEFAULT NULL,
  p_rooms text DEFAULT NULL,
  p_address_words text[] DEFAULT NULL,
  p_amount_min numeric DEFAULT NULL,
  p_amount_max numeric DEFAULT NULL,
  p_area_min numeric DEFAULT NULL,
  p_area_max numeric DEFAULT NULL,
  p_date_from text DEFAULT NULL,
  p_date_to text DEFAULT NULL,
  p_exclude_status text DEFAULT NULL,
  p_no_status boolean DEFAULT FALSE,
  p_date_order text DEFAULT 'created'
)
RETURNS json
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp
AS $fn$
  SELECT public.crm_clients_page_v3(
    p_user, p_table, p_limit, p_offset, p_types, p_completed, p_active_only, p_words,
    p_name_words, p_district, p_broker, p_jk, p_rooms, p_address_words, p_amount_min,
    p_amount_max, p_area_min, p_area_max, p_date_from, p_date_to, p_exclude_status,
    p_no_status, p_date_order, false
  );
$fn$;

REVOKE EXECUTE ON FUNCTION public.crm_clients_page_v2(uuid,text,int,int,text,text,boolean,text[],text[],text,text,text,text,text[],numeric,numeric,numeric,numeric,text,text,text,boolean,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_clients_page_v2(uuid,text,int,int,text,text,boolean,text[],text[],text,text,text,text,text[],numeric,numeric,numeric,numeric,text,text,text,boolean,text) TO service_role;

COMMIT;
