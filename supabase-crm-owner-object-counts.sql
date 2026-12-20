-- Apply after supabase-crm-dual-property-offers.sql.
BEGIN;

CREATE OR REPLACE FUNCTION public.crm_owner_object_rollup(
  p_owner_id bigint, p_direction text, p_status text, p_kind text, p_query text
) RETURNS TABLE(summary jsonb, matches_filter boolean, matches_address boolean)
LANGUAGE sql STABLE SET search_path = public, pg_temp AS $$
  WITH physical AS (
    SELECT CASE WHEN p.deal_type = 'both' THEN ARRAY['arenda','pokupka']
      ELSE ARRAY[COALESCE(public.crm_catalog_direction(p.deal_type),
        CASE p.status WHEN 'Сдано' THEN 'arenda' WHEN 'Продано' THEN 'pokupka' ELSE 'unknown' END)] END AS directions,
      CASE p.status WHEN 'Активно' THEN 'active' WHEN 'Сдано' THEN 'paused' WHEN 'Продано' THEN 'completed' ELSE 'archived' END AS state,
      p.property_type AS kind,
      CASE WHEN public.crm_can_access('properties',p.id::text) THEN NULLIF(concat_ws(' · ',NULLIF(btrim(p.address),''),NULLIF(btrim(p.complex_name),'')), '') END AS location
    FROM public.properties p WHERE p.crm_owner_table = 'owners' AND p.crm_owner_id = p_owner_id
    UNION ALL
    SELECT ARRAY[COALESCE(public.crm_catalog_direction(k.deal_type),
      CASE k.crm_deal_status WHEN 'rented' THEN 'arenda' WHEN 'sold' THEN 'pokupka' ELSE 'unknown' END)],
      CASE WHEN k.is_active IS DISTINCT FROM true THEN 'archived' WHEN k.crm_deal_status = 'rented' THEN 'paused'
        WHEN k.crm_deal_status = 'sold' THEN 'completed' ELSE 'active' END,
      k.prop_type, CASE WHEN public.crm_can_access('objects',k.krisha_id::text) THEN NULLIF(concat_ws(' · ',NULLIF(btrim(k.address),''),NULLIF(btrim(k.complex_name),'')), '') END
    FROM (SELECT DISTINCT ON (o.krisha_id) o.* FROM public.objects o
      WHERE o.crm_owner_table = 'owners' AND o.crm_owner_id = p_owner_id ORDER BY o.krisha_id, o.id) k
  ), offers AS (
    SELECT d.direction, p.state, p.kind FROM physical p CROSS JOIN LATERAL unnest(p.directions) AS d(direction)
  ), grouped AS (
    SELECT direction, jsonb_build_object('active',count(*) FILTER (WHERE state='active'),
      'paused',count(*) FILTER (WHERE state='paused'),'completed',count(*) FILTER (WHERE state='completed'),
      'archived',count(*) FILTER (WHERE state='archived')) AS counts FROM offers GROUP BY direction
  ), rollup AS (
    SELECT COALESCE(jsonb_object_agg(direction, counts), '{}') AS directions FROM grouped
  )
  SELECT jsonb_build_object('object_counts', jsonb_build_object('total',(SELECT count(*) FROM physical),'directions',r.directions,
    'locations', COALESCE((SELECT jsonb_agg(location ORDER BY location) FROM (SELECT DISTINCT location FROM physical WHERE location IS NOT NULL ORDER BY location LIMIT 2) locations),'[]')),
    'rental_status', CASE WHEN (r.directions #>> '{arenda,active}')::int > 0 THEN 'active'
      WHEN (r.directions #>> '{arenda,paused}')::int > 0 THEN 'paused' WHEN (r.directions #>> '{arenda,completed}')::int > 0 THEN 'completed' END,
    'sale_status', CASE WHEN (r.directions #>> '{pokupka,active}')::int > 0 THEN 'active'
      WHEN (r.directions #>> '{pokupka,paused}')::int > 0 THEN 'paused' WHEN (r.directions #>> '{pokupka,completed}')::int > 0 THEN 'completed' END),
    CASE WHEN p_status = 'none' THEN NOT EXISTS (SELECT 1 FROM physical) AND p_direction = '' AND p_kind = ''
      WHEN p_direction = '' AND p_status = '' AND p_kind = '' THEN true
      ELSE EXISTS (SELECT 1 FROM offers WHERE (p_direction = '' OR direction=p_direction)
        AND (p_status = '' OR state=p_status) AND (p_kind = '' OR kind=p_kind)) END,
    EXISTS (SELECT 1 FROM physical WHERE location ILIKE '%' || p_query || '%')
  FROM rollup r
$$;
REVOKE EXECUTE ON FUNCTION public.crm_owner_object_rollup(bigint,text,text,text,text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.list_catalog_owners(
  p_query text, p_kind text, p_status text, p_direction text, p_limit int, p_offset int, p_owner_id bigint DEFAULT NULL
)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT to_jsonb(o) || state.summary
  FROM public.owners o
  CROSS JOIN LATERAL public.crm_owner_object_rollup(o.id, p_direction,
    CASE WHEN o.status='archived' AND p_status='archived' THEN '' ELSE p_status END, p_kind, p_query) state
  WHERE public.crm_can_access('owners', o.id::text)
    AND (p_owner_id IS NULL OR o.id = p_owner_id)
    AND (o.status <> 'archived' OR p_status IN ('','archived','none'))
    AND (state.matches_filter OR (p_direction='' AND p_kind<>'' AND p_status IN ('','none','archived')
      AND (state.summary #>> '{object_counts,total}')::int=0
      AND COALESCE(o.object_details ->> 'type', CASE o.legacy_table
        WHEN 'owners_kvartiry' THEN 'Квартира' WHEN 'owners_doma' THEN 'Дом'
        WHEN 'owners_pomescheniya' THEN 'Помещение' WHEN 'owners_zemlya' THEN 'Участок' END) = p_kind
      AND (p_status <> 'archived' OR o.status='archived')))
    AND (NULLIF(p_query,'') IS NULL OR o.name ILIKE '%' || p_query || '%' OR o.phone ILIKE '%' || p_query || '%'
      OR COALESCE(o.object_details ->> 'address',o.legacy_data ->> 'address') ILIKE '%' || p_query || '%' OR state.matches_address)
  ORDER BY o.created_at DESC, o.id DESC
  LIMIT least(greatest(p_limit, 1), 200) OFFSET greatest(p_offset, 0)
$$;

CREATE OR REPLACE FUNCTION public.list_catalog_owners_sorted(
  p_query text, p_kind text, p_status text, p_direction text, p_limit int, p_offset int, p_owner_id bigint, p_sort text, p_broker_id bigint
)
RETURNS SETOF jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT to_jsonb(o) || state.summary
  FROM public.owners o
  CROSS JOIN LATERAL public.crm_owner_object_rollup(o.id, p_direction,
    CASE WHEN o.status='archived' AND p_status='archived' THEN '' ELSE p_status END, p_kind, p_query) state
  WHERE public.crm_can_access('owners', o.id::text)
    AND (p_owner_id IS NULL OR o.id = p_owner_id)
    AND (p_broker_id IS NULL OR o.broker_id = p_broker_id)
    AND (o.status <> 'archived' OR p_status IN ('','archived','none'))
    AND (state.matches_filter OR (p_direction='' AND p_kind<>'' AND p_status IN ('','none','archived')
      AND (state.summary #>> '{object_counts,total}')::int=0
      AND COALESCE(o.object_details ->> 'type', CASE o.legacy_table
        WHEN 'owners_kvartiry' THEN 'Квартира' WHEN 'owners_doma' THEN 'Дом'
        WHEN 'owners_pomescheniya' THEN 'Помещение' WHEN 'owners_zemlya' THEN 'Участок' END) = p_kind
      AND (p_status <> 'archived' OR o.status='archived')))
    AND (NULLIF(p_query,'') IS NULL OR o.name ILIKE '%' || p_query || '%' OR o.phone ILIKE '%' || p_query || '%'
      OR COALESCE(o.object_details ->> 'address',o.legacy_data ->> 'address') ILIKE '%' || p_query || '%' OR state.matches_address)
  ORDER BY CASE WHEN p_sort = 'name' THEN lower(o.name) END ASC NULLS LAST,
    CASE WHEN p_sort = 'oldest' THEN o.created_at END ASC NULLS LAST,
    CASE WHEN p_sort <> 'oldest' THEN o.created_at END DESC NULLS LAST, o.id DESC
  LIMIT least(greatest(p_limit, 1), 200) OFFSET greatest(p_offset, 0)
$$;

NOTIFY pgrst, 'reload schema';
COMMIT;
