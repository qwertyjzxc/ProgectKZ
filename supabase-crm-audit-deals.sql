-- Requires crm_contract_serial, crm_metric_time and crm_room_match.
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE OR REPLACE FUNCTION public.crm_deal_words_match(field_value text, term text)
RETURNS boolean LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN coalesce(term,'') = '' THEN true
    WHEN coalesce(field_value,'') = '' THEN false
    ELSE NOT EXISTS (
      SELECT FROM regexp_split_to_table(lower(term),'[^[:alnum:]]+') part
      WHERE part <> '' AND strpos(lower(field_value),part) = 0
    ) END
$$;

-- Caller RLS is preserved. Only identifiers for the requested page leave the database.
CREATE OR REPLACE FUNCTION public.crm_filtered_deals_page(
  p_table text, p_category text, p_filters jsonb, p_from timestamptz, p_to timestamptz, p_offset integer
) RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY INVOKER
SET search_path = pg_catalog, public SET jit = off AS $$
DECLARE
  result jsonb;
  ordering text := 'report_at DESC NULLS LAST, id DESC';
  today date := (now() AT TIME ZONE 'Asia/Almaty')::date;
  condition text := 'category = $1 AND ($3 IS NULL OR report_at >= $3) AND ($4 IS NULL OR report_at < $4 + interval ''1 millisecond'')';
  pair text[];
BEGIN
  IF p_table IS NULL OR p_table NOT IN ('deals_kvartiry','deals_pomescheniya','deals_zemlya')
     OR p_category NOT IN ('arenda','pokupka') OR p_offset < 0 OR p_offset IS NULL THEN
    RAISE EXCEPTION 'Некорректные параметры сделок';
  END IF;
  IF coalesce(p_filters->>'searchQuery','') <> '' THEN
    condition := condition || $where$ AND EXISTS (
      SELECT FROM unnest(ARRAY[coalesce(nullif(name,''),client),phone,district,broker,address,jk,contract]) field
      WHERE public.crm_deal_words_match(field, $2->>'searchQuery')
    )$where$;
  END IF;
  FOREACH pair SLICE 1 IN ARRAY ARRAY[
    ['filterClient','coalesce(nullif(name,''''),client)'],['filterDistrict','district'],
    ['filterAddress','address'],['filterJk','jk'],['filterBroker','broker']
  ] LOOP
    IF coalesce(p_filters->>pair[1],'') <> '' THEN
      condition := condition || format(' AND public.crm_deal_words_match(%s,$2->>%L)',pair[2],pair[1]);
    END IF;
  END LOOP;
  IF coalesce(p_filters->>'filterRooms','') <> '' THEN
    condition := condition || ' AND public.crm_room_match(rooms::text,$2->>''filterRooms'')';
  END IF;
  FOREACH pair SLICE 1 IN ARRAY ARRAY[
    ['filterAreaMin','square_metres','>='],['filterAreaMax','square_metres','<='],
    ['filterAmountMin','coalesce(commission,0)','>='],['filterAmountMax','coalesce(commission,0)','<=']
  ] LOOP
    IF coalesce(p_filters->>pair[1],'') <> '' THEN
      IF (p_filters->>pair[1]) !~ '^[0-9]{1,18}([.][0-9]{1,6})?$' THEN
        RAISE EXCEPTION 'Некорректное число';
      END IF;
      condition := condition || format(' AND %s %s ($2->>%L)::numeric',pair[2],pair[3],pair[1]);
    END IF;
  END LOOP;
  IF p_filters ? 'ending' THEN
    condition := condition || $where$ AND category='arenda' AND completed IN ('Сделка','Завершено')
      AND rental_released_at IS NULL AND rental_start_date <= $6 AND rental_end_date BETWEEN $6 AND $6 + 7$where$;
    ordering := 'rental_end_date, ' || ordering;
  END IF;
  IF p_filters->>'contractOrder' IN ('asc','desc') THEN
    ordering := 'public.crm_contract_serial(contract) ' ||
      CASE WHEN p_filters->>'contractOrder' = 'asc' THEN 'ASC' ELSE 'DESC' END || ' NULLS LAST, ' || ordering;
  END IF;
  EXECUTE format($query$
    WITH filtered AS NOT MATERIALIZED (
      SELECT id, contract, report_at, rental_end_date FROM (
        SELECT d.*, coalesce(public.crm_metric_time(d.completion_date), d.created_at) AS report_at,
          CASE WHEN btrim(d.area::text) ~ '^[0-9]+([.,][0-9]+)?$'
            THEN replace(btrim(d.area::text),',','.')::numeric *
              CASE WHEN d.type IN ('Земля','Участок','Земельный участок') AND d.category = 'pokupka'
                THEN CASE d.area_unit WHEN 'га' THEN 10000 WHEN 'сот' THEN 100 ELSE 1 END ELSE 1 END END AS square_metres
        FROM public.%I d
      ) src WHERE %s
    ), page AS (
      SELECT * FROM filtered ORDER BY %s LIMIT 50 OFFSET $5
    )
    SELECT jsonb_build_object('total',(SELECT count(*) FROM filtered),
      'ids',coalesce((SELECT jsonb_agg(id ORDER BY %s) FROM page),'[]'::jsonb))
  $query$,p_table,condition,ordering,ordering)
  INTO result USING p_category,p_filters,p_from,p_to,p_offset,today;
  RETURN result;
END $$;
REVOKE ALL ON FUNCTION public.crm_filtered_deals_page(text,text,jsonb,timestamptz,timestamptz,integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_filtered_deals_page(text,text,jsonb,timestamptz,timestamptz,integer) TO authenticated, service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
