-- Apply after supabase-crm-linked-deals.sql and supabase-crm-rental-periods.sql.
BEGIN;
SET LOCAL lock_timeout = '5s';

ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS origin_owner_id bigint;
CREATE UNIQUE INDEX IF NOT EXISTS properties_origin_owner_idx ON public.properties (origin_owner_id);

-- Cyrillic directions and addresses must compare the same way on C and UTF-8 locales.
CREATE OR REPLACE FUNCTION pg_temp.owner_catalog_fold(value text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT lower(translate(btrim(value),
    'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯӘҒҚҢӨҰҮҺІ',
    'абвгдеёжзийклмнопрстуфхцчшщъыьэюяәғқңөұүһі'))
$$;

WITH source AS (
  SELECT o.*, COALESCE(o.legacy_data, '{}'::jsonb) || COALESCE(o.object_details, '{}'::jsonb) AS fields
  FROM public.owners o
  WHERE o.legacy_table IN ('owners_kvartiry', 'owners_doma', 'owners_pomescheniya', 'owners_zemlya')
    OR o.object_details IS NOT NULL
), normalized AS (
  SELECT s.*,
    CASE COALESCE(NULLIF(btrim(fields ->> 'type'), ''), legacy_table)
      WHEN 'owners_kvartiry' THEN 'Квартира' WHEN 'Квартиры' THEN 'Квартира'
      WHEN 'owners_doma' THEN 'Дом' WHEN 'Дома' THEN 'Дом'
      WHEN 'owners_pomescheniya' THEN 'Помещение' WHEN 'Помещения' THEN 'Помещение'
      WHEN 'owners_zemlya' THEN 'Участок' WHEN 'Земля' THEN 'Участок'
      ELSE NULLIF(btrim(fields ->> 'type'), '')
    END AS kind,
    NULLIF(btrim(fields ->> 'address'), '') AS saved_address,
    NULLIF(btrim(fields ->> 'jk'), '') AS complex,
    NULLIF(btrim(fields ->> 'district'), '') AS saved_district,
    NULLIF(btrim(fields ->> 'location_line'), '') AS location,
    NULLIF(btrim(fields ->> 'premise_type'), '') AS premise,
    pg_temp.owner_catalog_fold(fields ->> 'status') AS previous_status,
    COALESCE(public.crm_catalog_direction(pg_temp.owner_catalog_fold(fields ->> 'deal_type')),
      public.crm_catalog_direction(pg_temp.owner_catalog_fold(fields ->> 'category'))) AS direction
  FROM source s
), formatted AS (
  SELECT n.*,
    CASE WHEN btrim(fields ->> 'rooms') ~ '^[1-9][0-9]{0,2}(\s*-?\s*комн\.?)?$'
      THEN substring(btrim(fields ->> 'rooms') FROM '^[0-9]+')::integer END AS saved_rooms,
    replace(btrim(CASE WHEN kind = 'Дом'
      THEN COALESCE(NULLIF(btrim(fields ->> 'house_area'), ''), fields ->> 'area')
      WHEN kind = 'Участок'
      THEN COALESCE(NULLIF(btrim(fields ->> 'land_area'), ''), fields ->> 'area')
      ELSE fields ->> 'area' END), ',', '.') AS area_text,
    regexp_replace(COALESCE(fields ->> 'price', ''), '[[:space:]  ₸]', '', 'g') AS price_text
  FROM normalized n
  WHERE kind IN ('Квартира', 'Дом', 'Помещение', 'Участок')
), candidates AS (
  SELECT f.*,
    CASE WHEN area_text ~ '^[0-9]{1,10}(\.[0-9]{1,4})?(\s*(м²|м2|сот\.?|га))?$'
      THEN NULLIF(substring(area_text FROM '^[0-9]+\.?[0-9]*')::numeric, 0) END AS saved_area,
    CASE WHEN price_text ~ '^[0-9]{1,15}([.,][0-9]{1,2})?$'
      THEN NULLIF(replace(price_text, ',', '.')::numeric, 0) END AS saved_price,
    CASE WHEN kind <> 'Участок' THEN 'м²'
      WHEN btrim(fields ->> 'area_unit') = 'га' OR area_text ~ 'га$' THEN 'га' ELSE 'сот' END AS saved_unit,
    NULLIF(regexp_replace(pg_temp.owner_catalog_fold(saved_address), '[[:space:][:punct:]«»–—№]', '', 'g'), '') AS address_key
  FROM formatted f
)
INSERT INTO public.properties (
  origin_owner_id, crm_owner_table, crm_owner_id, creator_id, broker_id, created_at,
  title, address, district, complex_name, property_type, rooms, area, area_unit, price, deal_type, status
)
SELECT c.id, 'owners', c.id, c.creator_id, c.broker_id, c.created_at,
  concat_ws(' · ', CASE WHEN c.kind = 'Квартира' AND c.saved_rooms IS NOT NULL
    THEN c.saved_rooms || '-комнатная квартира' ELSE c.kind END,
    COALESCE(c.saved_address, c.complex, c.location, c.premise,
      CASE WHEN c.saved_area IS NOT NULL THEN c.saved_area || ' ' || c.saved_unit END)),
  COALESCE(c.saved_address, ''), COALESCE(c.saved_district, ''), COALESCE(c.complex, ''),
  c.kind, c.saved_rooms, c.saved_area, c.saved_unit, COALESCE(c.saved_price, 0),
  COALESCE(c.direction, CASE c.previous_status WHEN 'сдано' THEN 'arenda' WHEN 'продано' THEN 'pokupka' END, ''),
  CASE WHEN c.previous_status = 'продано' THEN 'Продано' WHEN c.previous_status = 'сдано' THEN 'Сдано'
    WHEN c.status = 'active' THEN 'Активно' ELSE 'Неактивно' END
FROM candidates c
WHERE COALESCE(c.saved_address, c.complex, c.location, c.premise, c.saved_area::text, c.saved_price::text) IS NOT NULL
  -- Existing links may already represent the same unit, especially when only a building was recorded.
  AND NOT EXISTS (SELECT 1 FROM public.properties p WHERE p.crm_owner_table = 'owners' AND p.crm_owner_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM public.objects k WHERE k.crm_owner_table = 'owners' AND k.crm_owner_id = c.id)
  -- A possible match at the same address is left for review. No ownership is changed by a text match.
  AND NOT EXISTS (
    SELECT 1 FROM public.properties p
    WHERE c.address_key IS NOT NULL AND p.property_type = c.kind
      AND regexp_replace(pg_temp.owner_catalog_fold(p.address), '[[:space:][:punct:]«»–—№]', '', 'g') = c.address_key
      AND (c.saved_area IS NULL OR p.area IS NULL OR p.area = c.saved_area)
      AND (c.saved_rooms IS NULL OR p.rooms IS NULL OR p.rooms = c.saved_rooms)
  )
ON CONFLICT (origin_owner_id) DO NOTHING;

NOTIFY pgrst, 'reload schema';
COMMIT;
