BEGIN;

ALTER TABLE public.clients_arenda ADD COLUMN IF NOT EXISTS broker_id bigint, ADD COLUMN IF NOT EXISTS creator_id uuid;
ALTER TABLE public.clients_prodaja ADD COLUMN IF NOT EXISTS broker_id bigint, ADD COLUMN IF NOT EXISTS creator_id uuid;
ALTER TABLE public.clients_arenda ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE public.clients_prodaja ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE public.owners ADD COLUMN IF NOT EXISTS creator_id uuid;
ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS broker_id bigint, ADD COLUMN IF NOT EXISTS creator_id uuid;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS creator_id uuid;
ALTER TABLE public.clients_arenda ADD COLUMN IF NOT EXISTS source text DEFAULT '', ADD COLUMN IF NOT EXISTS contract_comment text DEFAULT '';
ALTER TABLE public.clients_prodaja ADD COLUMN IF NOT EXISTS source text DEFAULT '', ADD COLUMN IF NOT EXISTS contract_comment text DEFAULT '';
ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS deal_type text DEFAULT '', ADD COLUMN IF NOT EXISTS video_url text DEFAULT '',
  ADD COLUMN IF NOT EXISTS documents text DEFAULT '[]';

CREATE TABLE IF NOT EXISTS public.crm_record_grants (
  profile_id bigint NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  entity_table text NOT NULL CHECK (entity_table IN ('clients_arenda','clients_prodaja','owners','properties','deals_kvartiry','deals_pomescheniya','deals_zemlya','tasks')),
  entity_id text NOT NULL,
  granted_by uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (profile_id, entity_table, entity_id)
);
ALTER TABLE public.crm_record_grants ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_record_grants FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.crm_record_grants TO service_role;
CREATE INDEX IF NOT EXISTS crm_grants_entity_idx ON public.crm_record_grants(entity_table, entity_id);

-- Only map a historical broker name when it identifies one active profile.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['clients_arenda','clients_prodaja','deals_kvartiry','deals_pomescheniya','deals_zemlya'] LOOP
    EXECUTE format($sql$
      UPDATE public.%I r SET broker_id = p.id FROM (
        SELECT label, min(id) AS id FROM (
          SELECT id, COALESCE(NULLIF(btrim(concat_ws(' ', first_name, last_name)), ''), full_name) AS label
          FROM public.profiles WHERE is_active
        ) labels WHERE NULLIF(label, '') IS NOT NULL GROUP BY label HAVING count(*) = 1
      ) p WHERE r.broker_id IS NULL AND r.broker = p.label
    $sql$, t);
  END LOOP;
END $$;
UPDATE public.properties p SET broker_id = o.broker_id
FROM public.owners o WHERE p.crm_owner_table = 'owners' AND p.crm_owner_id = o.id AND p.broker_id IS NULL;

CREATE OR REPLACE FUNCTION public.crm_user_role(p_user uuid)
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
  SELECT CASE WHEN bool_or(role = 'admin') THEN 'admin'
              WHEN bool_or(role = 'manager') THEN 'manager'
              WHEN count(*) > 0 THEN 'user' END
  FROM public.profiles WHERE is_active AND user_id = p_user
$$;

CREATE OR REPLACE FUNCTION public.crm_has_record_access(p_user uuid, p_table text, p_id text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  staff_role text := public.crm_user_role(p_user);
  profiles bigint[];
  allowed boolean;
BEGIN
  IF staff_role IS NULL THEN RETURN false; END IF;
  IF staff_role IN ('admin','manager') THEN RETURN true; END IF;
  IF p_table = 'objects' THEN RETURN true; END IF;
  IF p_table NOT IN ('clients_arenda','clients_prodaja','owners','properties','deals_kvartiry','deals_pomescheniya','deals_zemlya','tasks') THEN
    RETURN false;
  END IF;
  SELECT array_agg(id) INTO profiles FROM public.profiles WHERE is_active AND user_id = p_user;
  IF EXISTS (SELECT 1 FROM public.crm_record_grants g WHERE g.profile_id = ANY(profiles)
             AND g.entity_table = p_table AND g.entity_id = p_id) THEN RETURN true; END IF;
  IF p_table = 'properties' THEN
    IF p_id !~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN RETURN false; END IF;
    SELECT (r.creator_id = p_user OR r.broker_id = ANY(profiles)) INTO allowed FROM public.properties r WHERE r.id = p_id::uuid;
  ELSIF p_id !~ '^[1-9][0-9]{0,17}$' THEN
    RETURN false;
  ELSIF p_table = 'tasks' THEN
    SELECT (r.creator_id = p_user OR EXISTS (
      SELECT 1 FROM public.task_assignees a WHERE a.task_id = r.id AND a.assignee_id = ANY(profiles)
    )) INTO allowed FROM public.tasks r WHERE r.id = p_id::bigint;
  ELSIF p_table LIKE 'deals_%' THEN
    EXECUTE format('SELECT broker_id = ANY($2) FROM public.%I WHERE id = $1', p_table) INTO allowed USING p_id::bigint, profiles;
  ELSE
    EXECUTE format('SELECT (creator_id = $3 OR broker_id = ANY($2)) FROM public.%I WHERE id = $1', p_table)
      INTO allowed USING p_id::bigint, profiles, p_user;
  END IF;
  RETURN COALESCE(allowed, false);
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_can_access(p_table text, p_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT public.crm_has_record_access((SELECT auth.uid()), p_table, p_id) $$;

CREATE OR REPLACE FUNCTION public.crm_can_manage()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT COALESCE(public.crm_user_role((SELECT auth.uid())) IN ('admin','manager'), false) $$;

CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$ SELECT COALESCE(public.crm_user_role((SELECT auth.uid())) = 'admin', false) $$;

REVOKE EXECUTE ON FUNCTION public.crm_user_role(uuid), public.crm_has_record_access(uuid,text,text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_user_role(uuid), public.crm_has_record_access(uuid,text,text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.crm_can_access(text,text), public.crm_can_manage() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_can_access(text,text), public.crm_can_manage() TO authenticated;

DO $$
DECLARE t text; p record;
BEGIN
  FOREACH t IN ARRAY ARRAY['clients_arenda','clients_prodaja','owners','properties','deals_kvartiry','deals_pomescheniya','deals_zemlya','tasks'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'public' AND tablename = t LOOP
      EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, t);
    END LOOP;
    EXECUTE format('CREATE POLICY crm_scoped_read ON public.%I FOR SELECT TO authenticated USING (public.crm_can_access(%L,id::text))', t, t);
    IF t IN ('tasks','properties') THEN
      EXECUTE format('CREATE POLICY crm_scoped_update ON public.%I FOR UPDATE TO authenticated USING (public.crm_can_access(%L,id::text)) WITH CHECK (public.crm_can_access(%L,id::text))', t, t, t);
    END IF;
    IF t LIKE 'deals_%' THEN
      EXECUTE format('CREATE POLICY crm_admin_write ON public.%I FOR ALL TO authenticated USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()))', t);
      EXECUTE format('CREATE POLICY crm_keep_completed_deals ON public.%I AS RESTRICTIVE FOR DELETE TO authenticated USING (COALESCE(completed, '''') NOT IN (''Сделка'', ''Завершено''))', t);
    END IF;
  END LOOP;
END $$;

-- Clients: a role with SELECT on some columns cannot read phone directly.
REVOKE INSERT, UPDATE, DELETE ON public.clients_arenda, public.clients_prodaja FROM authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM PUBLIC, anon, authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.properties FROM authenticated;
GRANT UPDATE (title, price, property_type, rooms, address, district, city, building_type, complex_name, year_built,
  area, bathroom, ceiling_height, description, contract_number, payment_method, contacts, image_url, image_urls)
  ON public.properties TO authenticated;
REVOKE INSERT, UPDATE, DELETE ON public.tasks FROM authenticated;
GRANT UPDATE (title, client, description, created_date, due_date, priority, status, completed_at) ON public.tasks TO authenticated;

DO $$
DECLARE p record;
BEGIN
  ALTER TABLE public.client_activity ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.task_assignees ENABLE ROW LEVEL SECURITY;
  ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
  FOR p IN SELECT tablename, policyname FROM pg_policies WHERE schemaname = 'public' AND tablename IN ('client_activity','task_assignees','notifications') LOOP
    EXECUTE format('DROP POLICY %I ON public.%I', p.policyname, p.tablename);
  END LOOP;
END $$;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['owners_kvartiry','owners_pomescheniya','owners_doma','owners_zemlya','clients_pokupka'] LOOP
    IF to_regclass(format('public.%I',t)) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM anon, authenticated',t);
    END IF;
  END LOOP;
END $$;
CREATE POLICY crm_activity_scope ON public.client_activity FOR SELECT TO authenticated
  USING (public.crm_can_access(client_table, client_id::text));
CREATE POLICY crm_task_people_scope ON public.task_assignees FOR SELECT TO authenticated
  USING (public.crm_can_access('tasks', task_id::text));
CREATE POLICY crm_notifications_read ON public.notifications FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = profile_id AND p.is_active AND p.user_id = (SELECT auth.uid()))
    AND ((SELECT public.crm_can_manage()) OR (type = 'task' AND public.crm_can_access('tasks', related_id::text))));
CREATE POLICY crm_notifications_mark_read ON public.notifications FOR UPDATE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = profile_id AND p.is_active AND p.user_id = (SELECT auth.uid())))
  WITH CHECK (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = profile_id AND p.is_active AND p.user_id = (SELECT auth.uid())));
REVOKE UPDATE, INSERT, DELETE ON public.notifications FROM authenticated;
GRANT UPDATE (is_read) ON public.notifications TO authenticated;
GRANT DELETE ON public.notifications TO authenticated;
CREATE POLICY crm_notifications_delete ON public.notifications FOR DELETE TO authenticated
  USING (EXISTS (SELECT 1 FROM public.profiles p WHERE p.id = profile_id AND p.is_active AND p.user_id = (SELECT auth.uid())));

GRANT SELECT ON public.owners TO authenticated;
GRANT SELECT (archived_at, source, contract_comment, broker_id) ON public.clients_arenda, public.clients_prodaja TO authenticated;
GRANT EXECUTE ON FUNCTION public.list_crm_owners(text,text,text,int,int) TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_visible_clients(p_table text)
RETURNS TABLE(id bigint,name text,phone text,address text,jk text,contract text,broker text,type text,completed text,created_at timestamptz)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF p_table IS NULL OR p_table NOT IN ('clients_arenda','clients_prodaja') THEN RAISE EXCEPTION 'bad table'; END IF;
  RETURN QUERY EXECUTE format('SELECT c.id,c.name,c.phone,c.address,c.jk,c.contract,c.broker,c.type,c.completed,c.created_at
    FROM public.%I c WHERE public.crm_has_record_access($1,$2,c.id::text)', p_table) USING auth.uid(), p_table;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.crm_visible_clients(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_visible_clients(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_create_task(p_task jsonb, p_assignees bigint[], p_creator uuid)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE created jsonb;
BEGIN
  created := public.create_crm_task(p_task, p_assignees);
  UPDATE public.tasks SET creator_id = p_creator WHERE id = (created ->> 'id')::bigint;
  RETURN created || jsonb_build_object('creator_id',p_creator);
END $$;
REVOKE EXECUTE ON FUNCTION public.crm_create_task(jsonb,bigint[],uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_create_task(jsonb,bigint[],uuid) TO service_role;

CREATE OR REPLACE FUNCTION public.crm_document_links(raw text)
RETURNS SETOF text LANGUAGE plpgsql IMMUTABLE SET search_path = public, pg_temp AS $$
DECLARE doc jsonb;
BEGIN
  IF raw IS NULL OR btrim(raw) = '' THEN RETURN; END IF;
  BEGIN
    doc := raw::jsonb;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN NEXT btrim(raw);
    RETURN;
  END;
  RETURN QUERY SELECT btrim(value #>> '{}')
    FROM jsonb_path_query(doc, 'strict $.** ? (@.type() == "string")') AS links(value);
END $$;
REVOKE EXECUTE ON FUNCTION public.crm_document_links(text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.crm_can_read_file(p_bucket text, p_name text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  uid uuid := auth.uid();
  staff_role text := public.crm_user_role(uid);
  needle text := p_bucket || '/' || p_name;
  t text;
  r record;
  found_link boolean := false;
  columns text;
BEGIN
  IF staff_role IS NULL OR p_bucket NOT IN ('attachments','deal-documents') OR p_name IS NULL OR p_name = '' THEN RETURN false; END IF;
  IF staff_role IN ('admin','manager') THEN RETURN true; END IF;
  FOREACH t IN ARRAY CASE p_bucket WHEN 'deal-documents'
    THEN ARRAY['deals_kvartiry','deals_pomescheniya','deals_zemlya']
    ELSE ARRAY['clients_arenda','clients_prodaja','owners','properties','tasks','deals_kvartiry','deals_pomescheniya','deals_zemlya'] END
  LOOP
    columns := 'ARRAY[documents]';
    IF t IN ('clients_arenda','clients_prodaja') THEN columns := 'ARRAY[documents,contract_file]'; END IF;
    FOR r IN EXECUTE format('SELECT id::text AS record_id FROM public.%I
      WHERE EXISTS (SELECT 1 FROM unnest(%s) AS files(value)
        CROSS JOIN LATERAL public.crm_document_links(value) AS links(url)
        WHERE substring(url FROM ''^https?://[^/[:space:]]+/storage/v1/object/(?:public/)?((?:attachments|deal-documents)/.+)$'') = $1)', t, columns) USING needle
    LOOP
      found_link := true;
      IF public.crm_has_record_access(uid,t,r.record_id) THEN RETURN true; END IF;
    END LOOP;
  END LOOP;
  RETURN NOT found_link AND starts_with(p_name, uid::text || '_');
END;
$$;
REVOKE EXECUTE ON FUNCTION public.crm_can_read_file(text,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_can_read_file(text,text) TO authenticated;

-- Private files are served as short-lived links after the same check used for cards.
DO $$
DECLARE p record;
BEGIN
  IF to_regclass('storage.objects') IS NULL THEN RETURN; END IF;
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    UPDATE storage.buckets SET public = false WHERE id IN ('attachments','deal-documents');
  END IF;
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
    AND policyname IN ('public read','auth insert','auth update','auth delete','crm_storage_public_read',
      'crm_storage_private_auth_read','crm_storage_auth_write','crm_storage_auth_update','crm_storage_auth_delete',
      'crm_public_images','crm_owned_upload','crm_owned_remove')
  LOOP
    EXECUTE format('DROP POLICY %I ON storage.objects',p.policyname);
  END LOOP;
  CREATE POLICY crm_public_images ON storage.objects FOR SELECT TO public USING (bucket_id = 'property-images');
  CREATE POLICY crm_owned_upload ON storage.objects FOR INSERT TO authenticated
    WITH CHECK (bucket_id IN ('property-images','attachments','deal-documents')
      AND starts_with(name, (SELECT auth.uid())::text || '_'));
  CREATE POLICY crm_owned_remove ON storage.objects FOR DELETE TO authenticated
    USING (bucket_id = 'property-images' AND ((SELECT public.is_admin()) OR starts_with(name,(SELECT auth.uid())::text || '_')));
END $$;

CREATE OR REPLACE FUNCTION public.crm_clients_page(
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
  p_no_status boolean DEFAULT FALSE
)
RETURNS json
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
BEGIN
  IF p_table NOT IN ('clients_arenda', 'clients_prodaja') THEN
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
  IF p_active_only THEN
    v_where_type := v_where_type || ' AND archived_at IS NULL';
  END IF;
  v_where_full := v_where_type;
  v_where_facet := v_where_type;

  -- статус (runtime-параметры, без хардкода кириллицы)
  IF p_no_status THEN
    v_where_full := v_where_full || ' AND (completed IS NULL OR completed = '''')';
  ELSIF p_completed IS NOT NULL AND p_completed <> '' THEN
    v_where_full := v_where_full || ' AND completed = ' || quote_literal(p_completed);
  ELSIF p_active_only AND p_exclude_status IS NOT NULL AND p_exclude_status <> '' THEN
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
    IF p_rooms ~ '^[0-9]{1,2}$' THEN
      v_rooms := format(
        $rooms$(rooms ~ %L OR EXISTS (
          SELECT 1 FROM regexp_matches(
            rooms, '(?<![0-9])([0-9]{1,2})[[:space:]]*[-–—][[:space:]]*([0-9]{1,2})(?![0-9])', 'g'
          ) AS span(bounds)
          WHERE %s BETWEEN LEAST(bounds[1]::int, bounds[2]::int)
                        AND GREATEST(bounds[1]::int, bounds[2]::int)
        ))$rooms$,
        '(^|[^0-9])' || p_rooms || '([^0-9]|$)', p_rooms::int
      );
    ELSE
      v_rooms := format('rooms LIKE %L', p_rooms || '%');
    END IF;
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
    'SELECT COALESCE(SUM(c), 0), COALESCE(json_object_agg(s, c), ''{}''::json) FROM (SELECT COALESCE(completed, '''') AS s, count(*) AS c FROM %I WHERE %s GROUP BY 1) t',
    p_table, v_where_type
  ) INTO v_total, v_by_type;

  EXECUTE format(
    'SELECT count(*) FROM %I WHERE %s',
    p_table, v_where_facet
  ) INTO v_total_facet;

  EXECUTE format(
    'SELECT COALESCE(json_object_agg(s, c), ''{}''::json) FROM (SELECT COALESCE(completed, '''') AS s, count(*) AS c FROM %I WHERE %s GROUP BY 1) t',
    p_table, v_where_full
  ) INTO v_by_status;

  EXECUTE format(
    'SELECT COALESCE(json_object_agg(s, c), ''{}''::json) FROM (SELECT COALESCE(completed, '''') AS s, count(*) AS c FROM %I WHERE %s GROUP BY 1) t',
    p_table, v_where_facet
  ) INTO v_by_facet;

  EXECUTE format(
    'SELECT COALESCE(json_agg(t ORDER BY created_at DESC), ''[]''::json) FROM (SELECT * FROM %I WHERE %s ORDER BY created_at DESC LIMIT %s OFFSET %s) t',
    p_table, v_where_full, p_limit, p_offset
  ) INTO v_rows;

  RETURN json_build_object('rows', v_rows, 'total', v_total, 'totalAll', v_total_facet, 'byType', v_by_type, 'byStatus', v_by_status, 'byStatusAll', v_by_facet);
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.crm_clients_page(uuid,text,int,int,text,text,boolean,text[],text[],text,text,text,text,text[],numeric,numeric,numeric,numeric,text,text,text,boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_clients_page(uuid,text,int,int,text,text,boolean,text[],text[],text,text,text,text,text[],numeric,numeric,numeric,numeric,text,text,text,boolean) TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
