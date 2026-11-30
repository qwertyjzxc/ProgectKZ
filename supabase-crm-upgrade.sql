-- ROMANOV.ESTATE CRM. Обновление действующей базы Supabase.
-- Вставьте файл целиком в Supabase → SQL Editor и запустите одним запросом.
-- Сначала подготовьте резервную копию. Выполняйте в окно обновления вместе с выкладкой CRM.
-- Скрипт рассчитан на существующую базу проекта и выполняется одной транзакцией.
-- При ошибке схема и данные откатываются. Таблицы старых собственников и их записи сохраняются.
-- Повторное применение сохраняет уже перенесённые карточки.
-- Названия блоков соответствуют историческим миграциям из Git.
-- Настройки окружения, расписание и интеграция Krisha.kz относятся к приложению.

BEGIN;
SET LOCAL search_path = public, pg_temp;

-- Проверка базовой схемы до изменений.
DO $$
DECLARE
  missing_tables text;
BEGIN
  SELECT string_agg(name, ', ' ORDER BY name) INTO missing_tables
  FROM unnest(ARRAY[
    'client_activity', 'clients_arenda', 'clients_prodaja', 'properties', 'objects',
    'owners_kvartiry', 'owners_pomescheniya', 'owners_doma', 'owners_zemlya',
    'deals_kvartiry', 'deals_pomescheniya', 'deals_zemlya', 'profiles', 'tasks', 'notifications'
  ]) AS required(name)
  WHERE to_regclass(format('public.%I', name)) IS NULL;

  IF missing_tables IS NOT NULL THEN
    RAISE EXCEPTION 'В базе отсутствуют таблицы CRM: %', missing_tables;
  END IF;
END $$;

-- Дополнительные поля и связь задач с исполнителями в старых установках.
ALTER TABLE public.clients_arenda ADD COLUMN IF NOT EXISTS amount_min numeric;
ALTER TABLE public.clients_prodaja ADD COLUMN IF NOT EXISTS amount_min numeric;
ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS description text DEFAULT '',
  ADD COLUMN IF NOT EXISTS created_date text DEFAULT '',
  ADD COLUMN IF NOT EXISTS completed_at timestamptz;

CREATE TABLE IF NOT EXISTS public.task_assignees (
  task_id bigint NOT NULL REFERENCES public.tasks(id) ON DELETE CASCADE,
  assignee_id bigint NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  PRIMARY KEY (task_id, assignee_id)
);

DO $$
BEGIN
  IF to_regprocedure('public.crm_user_role(uuid)') IS NULL
     AND EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'tasks' AND column_name = 'assignee_id') THEN
    INSERT INTO public.task_assignees (task_id, assignee_id)
    SELECT t.id, t.assignee_id FROM public.tasks t JOIN public.profiles p ON p.id = t.assignee_id
    ON CONFLICT (task_id, assignee_id) DO NOTHING;
  END IF;

  IF EXISTS (SELECT 1 FROM information_schema.columns
             WHERE table_schema = 'public' AND table_name = 'client_activity'
               AND column_name = 'client_id' AND data_type <> 'text') THEN
    ALTER TABLE public.client_activity ALTER COLUMN client_id TYPE text USING client_id::text;
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_task_assignees_assignee ON public.task_assignees(assignee_id);

-- =====================================================================
-- supabase-properties-district.sql
-- =====================================================================

-- ============================================================
-- Район в «Наших объектах»
-- Таблица: properties
-- Запустить в SQL Editor Supabase один раз.
-- После применения поле «Район» в форме объекта начнёт сохраняться.
-- ============================================================

ALTER TABLE properties ADD COLUMN IF NOT EXISTS district TEXT DEFAULT '';

-- =====================================================================
-- supabase-add-completion-date.sql
-- =====================================================================

-- Добавление колонки completion_date (дата завершения) в таблицы сделок

ALTER TABLE deals_kvartiry ADD COLUMN IF NOT EXISTS completion_date TEXT;
ALTER TABLE deals_pomescheniya ADD COLUMN IF NOT EXISTS completion_date TEXT;
ALTER TABLE deals_zemlya ADD COLUMN IF NOT EXISTS completion_date TEXT;

-- =====================================================================
-- supabase-deal-split.sql
-- =====================================================================

-- Совместная сделка: разбивка комиссии между участниками и доля компании
-- Выполнить в Supabase Dashboard → SQL Editor → Run

ALTER TABLE deals_kvartiry ADD COLUMN IF NOT EXISTS commission_split JSONB;
ALTER TABLE deals_pomescheniya ADD COLUMN IF NOT EXISTS commission_split JSONB;
ALTER TABLE deals_zemlya ADD COLUMN IF NOT EXISTS commission_split JSONB;

-- Обновить кэш схемы API, чтобы новая колонка стала видна сразу

-- =====================================================================
-- supabase-deals-category-unify.sql
-- =====================================================================

-- Выполнить в SQL Editor Supabase
-- Унификация категорий сделок: канон 'arenda' | 'pokupka'.
-- Переводит legacy-значение 'prodaja' (писалось из клиентов продажи) в 'pokupka',
-- чтобы сделки не выпадали из фильтров страницы сделок и аналитики.
-- Безопасно перезапускать (идемпотентно).

UPDATE deals_kvartiry SET category = 'pokupka' WHERE category = 'prodaja';
UPDATE deals_pomescheniya SET category = 'pokupka' WHERE category = 'prodaja';
UPDATE deals_zemlya SET category = 'pokupka' WHERE category = 'prodaja';

-- =====================================================================
-- supabase-krisha-clients.sql
-- =====================================================================

-- Выполнить в SQL Editor Supabase. Безопасно перезапускать (идемпотентно).
-- ТЗ п.15–16: Krisha — «снят с публикации» с датой, и связь «Клиенты ↔ Объекты».
-- Код совместим и до запуска: новые колонки отбрасываются с warn (supabase-column-fallback),
-- но без этой миграции блок «Предложенные объекты» работать не будет.

-- 1. objects (Krisha): дата снятия и поля для карточки объекта
ALTER TABLE public.objects ADD COLUMN IF NOT EXISTS owner_id BIGINT;
ALTER TABLE public.objects ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ;
ALTER TABLE public.objects ADD COLUMN IF NOT EXISTS district TEXT DEFAULT '';
ALTER TABLE public.objects ADD COLUMN IF NOT EXISTS complex_name TEXT DEFAULT '';
ALTER TABLE public.objects ADD COLUMN IF NOT EXISTS listing_updated TEXT DEFAULT '';

-- Уже снятые объявления: дата снятия неизвестна — берём последнюю дату, когда их видели
UPDATE public.objects SET removed_at = last_seen_at WHERE is_active = FALSE AND removed_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_objects_owner ON public.objects (owner_id);
CREATE INDEX IF NOT EXISTS idx_objects_removed ON public.objects (is_active, removed_at DESC);

-- 2. Связь «клиент ↔ объект»: подборка объектов клиента
--    source = 'krisha' (объявление из таблицы objects, по krisha_id)
--           | 'ours'   (объект из «Наших объектов», по property_id)
--    status = 'picked' (подобран) | 'sent' (отправлен клиенту) | 'viewed' (просмотрен)
CREATE TABLE IF NOT EXISTS public.client_objects (
  id          BIGINT GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  client_table TEXT NOT NULL,
  client_id   BIGINT NOT NULL,
  source      TEXT NOT NULL DEFAULT 'krisha',
  krisha_id   BIGINT,
  property_id UUID,
  status      TEXT NOT NULL DEFAULT 'picked',
  added_by    TEXT DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at     TIMESTAMPTZ,
  viewed_at   TIMESTAMPTZ,
  CONSTRAINT client_objects_source_chk CHECK (source IN ('krisha', 'ours')),
  CONSTRAINT client_objects_status_chk CHECK (status IN ('picked', 'sent', 'viewed')),
  CONSTRAINT client_objects_ref_chk CHECK (
    (source = 'krisha' AND krisha_id IS NOT NULL) OR (source = 'ours' AND property_id IS NOT NULL)
  )
);

-- Один и тот же объект не добавляется клиенту дважды
CREATE UNIQUE INDEX IF NOT EXISTS uq_client_objects_krisha
  ON public.client_objects (client_table, client_id, krisha_id) WHERE source = 'krisha';
CREATE UNIQUE INDEX IF NOT EXISTS uq_client_objects_ours
  ON public.client_objects (client_table, client_id, property_id) WHERE source = 'ours';
CREATE INDEX IF NOT EXISTS idx_client_objects_client ON public.client_objects (client_table, client_id);

-- Доступ — только через API (service_role, проверка сессии в route-auth).
-- RLS включён без политик для authenticated: напрямую из браузера таблица закрыта.
ALTER TABLE public.client_objects ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.client_objects FROM anon, authenticated;
GRANT ALL ON public.client_objects TO service_role;

-- =====================================================================
-- supabase-clients-card-v2.sql
-- =====================================================================

-- В卡片е v2: новые поля клиентов (площадь от/до, дата заезда, животные,
-- договор с клиентом), связь задач с клиентом для «Следующего действия»,
-- дата/статус договора в сделках. RPC v4: фильтры под диапазон площади
-- и мультивыбор района/ЖК (через запятую).
-- Выполнить в Supabase → SQL Editor → Run. Идемпотентно.
-- Код совместим и ДО запуска (лишние колонки отбрасываются с warn в логах).

-- 1. Клиенты: новые колонки (обе таблицы).
DO $$
DECLARE
  t text;
  cols text := '';
BEGIN
  FOREACH t IN ARRAY ARRAY['clients_arenda', 'clients_prodaja'] LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS area_min INTEGER', t);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS area_max INTEGER', t);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS move_in_date TEXT DEFAULT ''''', t);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS pets TEXT DEFAULT ''''', t);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS contract_status TEXT DEFAULT ''''', t);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS contract_date TEXT DEFAULT ''''', t);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS contract_valid_until TEXT DEFAULT ''''', t);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS contract_file TEXT DEFAULT ''''', t);
  END LOOP;
END $$;

-- Старое текстовое area переносим в диапазон (одиночное число = и от, и до).
UPDATE clients_arenda SET area_min = NULLIF(regexp_replace(area, '[^0-9.]', '', 'g'), '')::numeric::int,
       area_max = NULLIF(regexp_replace(area, '[^0-9.]', '', 'g'), '')::numeric::int
WHERE area ~ '^[0-9]+(\.[0-9]+)?$' AND area_min IS NULL AND area_max IS NULL;
UPDATE clients_prodaja SET area_min = NULLIF(regexp_replace(area, '[^0-9.]', '', 'g'), '')::numeric::int,
       area_max = NULLIF(regexp_replace(area, '[^0-9.]', '', 'g'), '')::numeric::int
WHERE area ~ '^[0-9]+(\.[0-9]+)?$' AND area_min IS NULL AND area_max IS NULL;

-- 2. Задачи: связь с клиентом для «Следующего действия».
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS client_id BIGINT;
ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS client_table TEXT DEFAULT '';
CREATE INDEX IF NOT EXISTS idx_tasks_client ON public.tasks (client_id);

-- 3. Сделки: дата и статус договора (из формы «Завершить сделку»).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['deals_kvartiry', 'deals_pomescheniya', 'deals_zemlya'] LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS contract_date TEXT DEFAULT ''''', t);
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS contract_status TEXT DEFAULT ''''', t);
  END LOOP;
END $$;

-- =====================================================================
-- supabase-clients-list-filters.sql
-- =====================================================================

-- Apply after supabase-clients-card-v2.sql. Keep the RPC signature and result shape.
-- Hide closed clients in the active view and match room options and ranges.

CREATE OR REPLACE FUNCTION public.get_clients_page(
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
  IF p_table NOT IN ('clients_arenda', 'clients_prodaja', 'test_clients') THEN
    RAISE EXCEPTION 'bad table';
  END IF;
  IF p_limit IS NULL OR p_limit < 1 THEN p_limit := 50; END IF;
  IF p_limit > 500 THEN p_limit := 500; END IF;
  IF p_offset IS NULL OR p_offset < 0 THEN p_offset := 0; END IF;

  -- scope типа
  IF p_types IS NOT NULL AND p_types <> '' THEN
    v_where_type := 'type = ANY (string_to_array(' || quote_literal(p_types) || ', '',''))';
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

REVOKE EXECUTE ON FUNCTION public.get_clients_page(text, int, int, text, text, boolean, text[], text[], text, text, text, text, text[], numeric, numeric, numeric, numeric, text, text, text, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_clients_page(text, int, int, text, text, boolean, text[], text[], text, text, text, text, text[], numeric, numeric, numeric, numeric, text, text, text, boolean) TO service_role;

-- =====================================================================
-- supabase-complete-client-deal.sql
-- =====================================================================

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['deals_kvartiry', 'deals_pomescheniya', 'deals_zemlya'] LOOP
    EXECUTE format('ALTER TABLE public.%I
      ADD COLUMN IF NOT EXISTS client_table text,
      ADD COLUMN IF NOT EXISTS client_id bigint,
      ADD COLUMN IF NOT EXISTS object_source text,
      ADD COLUMN IF NOT EXISTS object_ref text,
      ADD COLUMN IF NOT EXISTS owner_table text,
      ADD COLUMN IF NOT EXISTS owner_id bigint,
      ADD COLUMN IF NOT EXISTS broker_id bigint,
      ADD COLUMN IF NOT EXISTS expenses numeric CHECK (expenses >= 0),
      ADD COLUMN IF NOT EXISTS completion_key uuid,
      ADD COLUMN IF NOT EXISTS snapshot jsonb', t);
    EXECUTE format('CREATE UNIQUE INDEX IF NOT EXISTS %I ON public.%I (completion_key) WHERE completion_key IS NOT NULL',
      t || '_completion_key_idx', t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (client_table, client_id, id) WHERE client_id IS NOT NULL',
      t || '_client_ref_idx', t);
  END LOOP;
END $$;

ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS crm_owner_table text, ADD COLUMN IF NOT EXISTS crm_owner_id bigint,
  ADD COLUMN IF NOT EXISTS broker_id bigint, ADD COLUMN IF NOT EXISTS deal_type text DEFAULT '';
ALTER TABLE public.objects ADD COLUMN IF NOT EXISTS crm_owner_table text, ADD COLUMN IF NOT EXISTS crm_owner_id bigint;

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
  v_property_id uuid;
  v_matching_properties int;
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
    IF v_address IS NULL THEN RAISE EXCEPTION 'Укажите адрес объекта сделки'; END IF;
    v_type := p_input #>> '{object,type}';
    IF v_type IS NULL OR v_type NOT IN ('Квартира', 'Помещение', 'Дом', 'Участок') THEN
      RAISE EXCEPTION 'Укажите тип недвижимости для сделки';
    END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(v_type || ':' || lower(v_address), 0));
    SELECT count(*) INTO v_matching_properties FROM public.properties
      WHERE lower(btrim(address)) = lower(v_address) AND property_type = v_type;
    IF v_matching_properties > 1 THEN RAISE EXCEPTION 'По этому адресу несколько объектов. Выберите нужный в каталоге'; END IF;
    IF v_matching_properties = 1 THEN
      SELECT to_jsonb(o) INTO v_object FROM public.properties o
        WHERE lower(btrim(address)) = lower(v_address) AND property_type = v_type LIMIT 1 FOR UPDATE;
      IF v_object IS NOT NULL THEN
        v_source := 'ours';
        v_ref := v_object ->> 'id';
      END IF;
    END IF;
    IF v_object IS NULL THEN
      v_object := jsonb_build_object('address', v_address, 'title', v_address, 'property_type', v_type);
    END IF;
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

  IF v_source = 'manual' THEN
    INSERT INTO public.properties(title, address, property_type, price, status, broker_id, deal_type, crm_owner_table, crm_owner_id)
      VALUES (v_address, v_address, v_type, v_amount,
        CASE v_category WHEN 'arenda' THEN 'Сдано' ELSE 'Продано' END, v_broker_id, v_category, v_owner_table, v_owner_id)
      RETURNING id INTO v_property_id;
    v_ref := v_property_id::text;
  ELSIF v_owner_id IS NOT NULL AND v_object ->> 'crm_owner_id' IS NULL THEN
    IF v_source = 'ours' THEN
      UPDATE public.properties SET crm_owner_table = v_owner_table, crm_owner_id = v_owner_id WHERE id = v_ref::uuid;
    ELSE
      UPDATE public.objects SET crm_owner_table = v_owner_table, crm_owner_id = v_owner_id WHERE id = (v_object ->> 'id')::bigint;
    END IF;
  END IF;
  v_source := CASE WHEN v_source <> 'krisha' THEN 'INTERNAL'
    WHEN (v_object ->> 'owner_id')::bigint = p_own_krisha_profile THEN 'KRISHA_OWN' ELSE 'KRISHA_MARKET' END;

  v_deal := (v_client - ARRAY['id', 'created_at', 'contract', 'documents', 'contract_kind', 'notes', 'contract_date', 'contract_status'])
    || (p_input - ARRAY['object', 'owner']) || jsonb_build_object(
      'name', COALESCE(NULLIF(v_client ->> 'name', ''), 'Сделка'), 'client', COALESCE(v_client ->> 'name', ''),
      'category', v_category, 'type', v_type, 'broker', v_broker, 'broker_id', v_broker_id,
      'address', COALESCE(v_object ->> 'address', ''), 'district', COALESCE(v_object ->> 'district', ''),
      'rooms', COALESCE(v_object ->> 'rooms', ''), 'area', COALESCE(v_object ->> 'area', ''),
      'jk', COALESCE(v_object ->> 'complex_name', ''), 'area_unit', CASE v_type WHEN 'Участок' THEN 'сот' ELSE 'м²' END,
      'completed', 'Сделка', 'stage', 'Сделка закрыта', 'date', COALESCE(NULLIF(v_client ->> 'date', ''), v_date::text),
      'people_count', COALESCE((v_client ->> 'people_count')::int, 1),
      'client_table', p_client_table, 'client_id', p_client_id, 'object_source', v_source, 'object_ref', v_ref,
      'owner_table', v_owner_table, 'owner_id', v_owner_id, 'owner_name', v_owner_name, 'completion_key', p_key
    );
  IF NULLIF(v_deal ->> 'contract_date', '') IS NOT NULL THEN PERFORM (v_deal ->> 'contract_date')::date; END IF;
  v_deal := v_deal || jsonb_build_object('snapshot', jsonb_build_object(
    'client_type', v_client ->> 'type', 'client', v_deal ->> 'client', 'broker', v_broker,
    'object', jsonb_build_object('title', v_object ->> 'title', 'address', v_deal ->> 'address',
      'type', v_type, 'rooms', v_deal ->> 'rooms', 'area', v_deal ->> 'area', 'listed_price', v_object -> 'price'),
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

-- =====================================================================
-- supabase-client-object-viewings.sql
-- =====================================================================

ALTER TABLE public.client_objects
  ADD COLUMN IF NOT EXISTS object_source text,
  ADD COLUMN IF NOT EXISTS broker_id bigint,
  ADD COLUMN IF NOT EXISTS viewing_at timestamptz,
  ADD COLUMN IF NOT EXISTS viewing_result text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS client_comment text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS broker_comment text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS rejection_reason text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS favorite boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS viewing_task_id bigint REFERENCES public.tasks(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS removed_at timestamptz;

UPDATE public.client_objects l SET object_source =
  CASE WHEN l.source = 'ours' THEN 'INTERNAL'
    WHEN EXISTS (SELECT 1 FROM public.objects o WHERE o.krisha_id = l.krisha_id AND o.owner_id = 10800559)
      THEN 'KRISHA_OWN' ELSE 'KRISHA_MARKET' END
WHERE l.object_source IS NULL;

ALTER TABLE public.client_objects DROP CONSTRAINT IF EXISTS client_objects_status_chk;
ALTER TABLE public.client_objects ADD CONSTRAINT client_objects_status_chk
  CHECK (status IN ('picked', 'sent', 'viewing_scheduled', 'viewed', 'interested', 'rejected'));
ALTER TABLE public.client_objects DROP CONSTRAINT IF EXISTS client_objects_origin_chk;
ALTER TABLE public.client_objects ADD CONSTRAINT client_objects_origin_chk
  CHECK (object_source IN ('KRISHA_MARKET', 'KRISHA_OWN', 'INTERNAL'));

CREATE OR REPLACE FUNCTION public.update_client_object_viewing(p_id bigint, p_actor uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $fn$
DECLARE
  old_link public.client_objects;
  link public.client_objects;
  v_client text;
  v_object text;
  v_actor text;
  v_task_due text;
  v_profile bigint;
  v_event text;
  v_changes jsonb;
  v_complete boolean;
  v_labels jsonb := '{"picked":"Подобран","sent":"Отправлен","viewing_scheduled":"Просмотр назначен","viewed":"Просмотрен","interested":"Интересует","rejected":"Отказался"}';
  v_fields jsonb := '{"status":"Статус объекта","viewing_at":"Дата и время просмотра","viewing_result":"Результат просмотра","client_comment":"Комментарий клиента","broker_comment":"Комментарий брокера","rejection_reason":"Причина отказа","favorite":"Избранное"}';
BEGIN
  SELECT * INTO old_link FROM public.client_objects WHERE id = p_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('not_found', true); END IF;
  IF old_link.removed_at IS NOT NULL THEN
    RETURN CASE WHEN p_patch ->> 'remove' = 'true' THEN '{"removed":true}'::jsonb ELSE '{"not_found":true}'::jsonb END;
  END IF;
  IF old_link.client_table NOT IN ('clients_arenda', 'clients_prodaja') THEN
    RAISE EXCEPTION 'Недопустимая связь с клиентом';
  END IF;

  link := old_link;
  IF p_patch ->> 'remove' = 'true' THEN
    link.removed_at := now();
  ELSE
    IF p_patch ? 'status' THEN link.status := p_patch ->> 'status'; END IF;
    IF p_patch ? 'viewing_at' THEN
      link.viewing_at := NULLIF(p_patch ->> 'viewing_at', '')::timestamp AT TIME ZONE 'Asia/Almaty';
    END IF;
    IF p_patch ? 'viewing_result' THEN link.viewing_result := btrim(p_patch ->> 'viewing_result'); END IF;
    IF p_patch ? 'client_comment' THEN link.client_comment := btrim(p_patch ->> 'client_comment'); END IF;
    IF p_patch ? 'broker_comment' THEN link.broker_comment := btrim(p_patch ->> 'broker_comment'); END IF;
    IF p_patch ? 'rejection_reason' THEN link.rejection_reason := btrim(p_patch ->> 'rejection_reason'); END IF;
    IF p_patch ? 'favorite' THEN link.favorite := (p_patch ->> 'favorite')::boolean; END IF;

    IF link.status IS NULL OR NOT v_labels ? link.status THEN RAISE EXCEPTION 'Некорректный статус объекта'; END IF;
    IF link.status = 'viewing_scheduled' AND link.viewing_at IS NULL THEN
      RAISE EXCEPTION 'Укажите дату и время просмотра';
    END IF;
    IF link.status = 'viewing_scheduled' AND old_link.status <> 'viewing_scheduled' AND
       link.viewing_at IS DISTINCT FROM old_link.viewing_at AND NOT (p_patch ? 'viewing_result') THEN
      link.viewing_result := '';
    END IF;
    IF link.status = 'rejected' AND link.rejection_reason = '' THEN
      RAISE EXCEPTION 'Укажите причину отказа от объекта';
    END IF;
    IF p_patch ->> 'complete_viewing' = 'true' AND link.status NOT IN ('viewed', 'interested', 'rejected') THEN
      RAISE EXCEPTION 'Выберите результативный статус просмотра';
    END IF;
    v_complete := COALESCE(p_patch ->> 'complete_viewing' = 'true', false)
      OR (link.status = 'viewed' AND (old_link.status <> 'viewed' OR p_patch ? 'viewing_result'));
    IF v_complete AND link.viewing_result = '' THEN
      RAISE EXCEPTION 'Укажите результат просмотра';
    END IF;
    IF link.status = 'sent' THEN link.sent_at := COALESCE(link.sent_at, now()); END IF;
    IF v_complete AND (old_link.status = 'viewing_scheduled' OR old_link.viewed_at IS NULL) THEN
      link.viewed_at := now();
      link.viewing_at := COALESCE(link.viewing_at, link.viewed_at);
    END IF;
    IF p_patch ->> 'create_task' = 'true' AND link.status <> 'viewing_scheduled' THEN
      RAISE EXCEPTION 'Задачу можно создать при назначении просмотра';
    END IF;
  END IF;

  EXECUTE format('SELECT name FROM public.%I WHERE id = $1', link.client_table) INTO v_client USING link.client_id;
  IF link.source = 'krisha' THEN
    v_object := 'Krisha №' || link.krisha_id;
  ELSE
    SELECT NULLIF(title, '') INTO v_object FROM public.properties WHERE id = link.property_id;
    v_object := COALESCE(v_object, 'Внутренний объект');
  END IF;

  IF link.removed_at IS NULL AND link.status = 'viewing_scheduled' THEN
    v_task_due := to_char(link.viewing_at AT TIME ZONE 'Asia/Almaty', 'YYYY-MM-DD"T"HH24:MI');
    IF link.viewing_task_id IS NOT NULL AND link.viewing_at IS DISTINCT FROM old_link.viewing_at THEN
      UPDATE public.tasks SET due_date = v_task_due WHERE id = link.viewing_task_id AND status <> 'Завершено';
    END IF;
    IF p_patch ->> 'create_task' = 'true' AND (link.viewing_task_id IS NULL OR
       (link.viewing_at IS DISTINCT FROM old_link.viewing_at AND
        NOT EXISTS (SELECT 1 FROM public.tasks WHERE id = link.viewing_task_id AND status <> 'Завершено'))) THEN
      SELECT id INTO v_profile FROM public.profiles WHERE is_active AND id = (p_patch ->> 'assignee_id')::bigint;
      IF v_profile IS NULL THEN RAISE EXCEPTION 'Выберите ответственного за просмотр'; END IF;
      INSERT INTO public.tasks (title, client, client_table, client_id, description, due_date, status)
        VALUES ('Провести просмотр: ' || v_object, COALESCE(v_client, ''), link.client_table, link.client_id,
          'Просмотр объекта из подборки клиента', v_task_due, 'Запланировано') RETURNING id INTO link.viewing_task_id;
      INSERT INTO public.task_assignees (task_id, assignee_id) VALUES (link.viewing_task_id, v_profile);
    END IF;
  END IF;

  IF link IS NOT DISTINCT FROM old_link THEN RETURN jsonb_build_object('success', true); END IF;
  UPDATE public.client_objects SET
    status = link.status, viewing_at = link.viewing_at, viewing_result = link.viewing_result,
    client_comment = link.client_comment, broker_comment = link.broker_comment, rejection_reason = link.rejection_reason,
    favorite = link.favorite, sent_at = link.sent_at, viewed_at = link.viewed_at,
    viewing_task_id = link.viewing_task_id, removed_at = link.removed_at
  WHERE id = p_id;

  SELECT COALESCE(NULLIF(btrim(concat_ws(' ', first_name, last_name)), ''), full_name) INTO v_actor
    FROM public.profiles WHERE user_id = p_actor ORDER BY is_active DESC, id LIMIT 1;
  SELECT COALESCE(jsonb_agg(jsonb_build_object('field', f.key, 'label', f.value,
    'oldValue', CASE WHEN f.key = 'status' THEN v_labels ->> old_link.status
                     WHEN f.key = 'viewing_at' THEN to_char(old_link.viewing_at AT TIME ZONE 'Asia/Almaty', 'DD.MM.YYYY HH24:MI')
                     WHEN f.key = 'favorite' THEN CASE WHEN old_link.favorite THEN 'Да' ELSE 'Нет' END
                     ELSE to_jsonb(old_link) ->> f.key END,
    'newValue', CASE WHEN f.key = 'status' THEN v_labels ->> link.status
                     WHEN f.key = 'viewing_at' THEN to_char(link.viewing_at AT TIME ZONE 'Asia/Almaty', 'DD.MM.YYYY HH24:MI')
                     WHEN f.key = 'favorite' THEN CASE WHEN link.favorite THEN 'Да' ELSE 'Нет' END
                     ELSE to_jsonb(link) ->> f.key END)), '[]'::jsonb)
    INTO v_changes FROM jsonb_each_text(v_fields) f
    WHERE (to_jsonb(old_link) -> f.key) IS DISTINCT FROM (to_jsonb(link) -> f.key);
  v_event := CASE
    WHEN link.removed_at IS NOT NULL THEN 'Убрал объект из подборки'
    WHEN link.viewing_task_id IS DISTINCT FROM old_link.viewing_task_id THEN 'Создал задачу на просмотр'
    WHEN link.status = 'viewing_scheduled' AND
      (link.status <> old_link.status OR link.viewing_at IS DISTINCT FROM old_link.viewing_at) THEN 'Назначил просмотр'
    WHEN link.viewed_at IS DISTINCT FROM old_link.viewed_at THEN 'Завершил просмотр'
    WHEN link.sent_at IS DISTINCT FROM old_link.sent_at THEN 'Отметил отправку клиенту'
    ELSE 'Обновил связь с объектом' END;
  INSERT INTO public.client_activity (client_table, client_id, client_name, action, message, actor_id, actor_name, changes)
    VALUES (link.client_table, link.client_id, COALESCE(v_client, ''), 'event',
      v_event || ' · ' || v_object, p_actor::text, COALESCE(NULLIF(v_actor, ''), 'Сотрудник'), v_changes);
  RETURN jsonb_build_object('success', true);
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.update_client_object_viewing(bigint, uuid, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_client_object_viewing(bigint, uuid, jsonb) TO service_role;

-- =====================================================================
-- supabase-owners-and-task-context.sql
-- =====================================================================

CREATE TABLE IF NOT EXISTS public.owners (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  name text NOT NULL,
  phone text DEFAULT '',
  party_type text,
  source text DEFAULT '',
  broker_id bigint,
  broker text DEFAULT '',
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived')),
  notes text DEFAULT '',
  documents text DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(),
  legacy_table text,
  legacy_id bigint,
  legacy_data jsonb,
  UNIQUE (legacy_table, legacy_id)
);
ALTER TABLE public.owners ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.owners FROM anon, authenticated;
GRANT ALL ON public.owners TO service_role;

ALTER TABLE public.tasks ADD COLUMN IF NOT EXISTS entity_table text, ADD COLUMN IF NOT EXISTS entity_id text;
CREATE INDEX IF NOT EXISTS tasks_context_idx ON public.tasks (entity_table, entity_id) WHERE entity_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS properties_owner_idx ON public.properties (crm_owner_table, crm_owner_id);
CREATE INDEX IF NOT EXISTS objects_crm_owner_idx ON public.objects (crm_owner_table, crm_owner_id);

-- Lock source tables during the copy; every source row has an independent identity.
LOCK TABLE public.owners_kvartiry, public.owners_pomescheniya, public.owners_doma, public.owners_zemlya IN SHARE MODE;
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['owners_kvartiry','owners_pomescheniya','owners_doma','owners_zemlya'] LOOP
    EXECUTE format($q$
      INSERT INTO public.owners (name, phone, broker, broker_id, status, notes, documents, created_at, legacy_table, legacy_id, legacy_data)
      SELECT COALESCE(o.name, ''), o.phone, o.broker, (
        SELECT CASE WHEN count(*) = 1 THEN min(p.id) END FROM public.profiles p
        WHERE p.is_active AND COALESCE(NULLIF(btrim(concat_ws(' ', p.first_name, p.last_name)), ''), p.full_name) = NULLIF(o.broker, '')
      ), CASE WHEN o.status IN ('Архив', 'Архивный') THEN 'archived'
              WHEN o.status IN ('Приостановлен', 'Заморожен') THEN 'paused' ELSE 'active' END,
      o.notes, o.documents, COALESCE(o.created_at, now()), %L, o.id, to_jsonb(o)
      FROM public.%I o ON CONFLICT (legacy_table, legacy_id) DO NOTHING
    $q$, t, t);
  END LOOP;

  FOREACH t IN ARRAY ARRAY['deals_kvartiry','deals_pomescheniya','deals_zemlya'] LOOP
    EXECUTE format('UPDATE public.%I d SET owner_table = ''owners'', owner_id = o.id
      FROM public.owners o WHERE d.owner_table = o.legacy_table AND d.owner_id = o.legacy_id', t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (owner_table, owner_id)', t || '_owner_ref_idx', t);
  END LOOP;
END $$;

UPDATE public.properties p SET crm_owner_table = 'owners', crm_owner_id = o.id
FROM public.owners o WHERE p.crm_owner_table = o.legacy_table AND p.crm_owner_id = o.legacy_id;
UPDATE public.objects p SET crm_owner_table = 'owners', crm_owner_id = o.id
FROM public.owners o WHERE p.crm_owner_table = o.legacy_table AND p.crm_owner_id = o.legacy_id;
UPDATE public.client_activity a SET client_table = 'owners', client_id = o.id
FROM public.owners o WHERE a.client_table = o.legacy_table AND a.client_id::text = o.legacy_id::text;
UPDATE public.tasks t SET entity_table = 'owners', entity_id = o.id::text, client_table = NULL, client_id = NULL
FROM public.owners o WHERE t.client_table = o.legacy_table AND t.client_id = o.legacy_id AND t.entity_table IS NULL;
UPDATE public.tasks t SET entity_table = 'owners', entity_id = o.id::text
FROM public.owners o WHERE t.entity_table = o.legacy_table AND t.entity_id = o.legacy_id::text;

CREATE OR REPLACE FUNCTION public.list_crm_owners(p_query text, p_kind text, p_status text, p_limit int, p_offset int)
RETURNS SETOF public.owners
LANGUAGE sql STABLE
SET search_path = public, pg_temp
AS $$
  SELECT o.* FROM public.owners o
  WHERE (NULLIF(p_status, '') IS NULL OR o.status = p_status)
    AND (NULLIF(p_query, '') IS NULL OR o.name ILIKE '%' || p_query || '%' OR o.phone ILIKE '%' || p_query || '%')
    AND (NULLIF(p_kind, '') IS NULL OR EXISTS (
      SELECT 1 FROM public.properties p WHERE p.crm_owner_table = 'owners' AND p.crm_owner_id = o.id
        AND p.status = 'Активно' AND p.property_type = p_kind
    ) OR EXISTS (
      SELECT 1 FROM public.objects k WHERE k.crm_owner_table = 'owners' AND k.crm_owner_id = o.id
        AND k.is_active AND k.prop_type = p_kind
    ))
  ORDER BY o.created_at DESC, o.id DESC
  LIMIT least(greatest(p_limit, 1), 200) OFFSET greatest(p_offset, 0)
$$;

REVOKE EXECUTE ON FUNCTION public.list_crm_owners(text,text,text,int,int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_crm_owners(text,text,text,int,int) TO service_role;

CREATE OR REPLACE FUNCTION public.create_crm_task(p_task jsonb, p_assignees bigint[])
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE created public.tasks;
BEGIN
  IF EXISTS (SELECT 1 FROM unnest(p_assignees) participant(profile_id) WHERE NOT EXISTS (
    SELECT 1 FROM public.profiles p WHERE p.id = participant.profile_id
  )) THEN RAISE EXCEPTION 'Ответственный сотрудник не найден'; END IF;
  INSERT INTO public.tasks (title, client, description, created_date, due_date, priority, status, completed_at,
    client_table, client_id, entity_table, entity_id)
  SELECT title, client, description, created_date, due_date, priority, status, completed_at,
    client_table, client_id, entity_table, entity_id
  FROM jsonb_populate_record(NULL::public.tasks, p_task) RETURNING * INTO created;
  INSERT INTO public.task_assignees (task_id, assignee_id)
    SELECT created.id, id FROM (SELECT DISTINCT unnest(p_assignees) AS id) a;
  RETURN to_jsonb(created);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_crm_task(jsonb,bigint[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_crm_task(jsonb,bigint[]) TO service_role;

CREATE OR REPLACE FUNCTION public.remember_crm_krisha_listing(p_krisha_id bigint, p_listing jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE object public.objects;
BEGIN
  PERFORM pg_advisory_xact_lock(p_krisha_id);
  SELECT * INTO object FROM public.objects WHERE krisha_id = p_krisha_id ORDER BY id LIMIT 1;
  IF NOT FOUND THEN
    INSERT INTO public.objects (krisha_id, owner_id, deal_type, prop_type, title, price, price_text, rooms, area, floor,
      address, description, image_url, krisha_url, district, complex_name, listing_updated, is_active, last_seen_at)
    SELECT p_krisha_id, owner_id, deal_type, prop_type, title, price, price_text, rooms, area, floor,
      address, description, image_url, krisha_url, district, complex_name, listing_updated, true, now()
    FROM jsonb_populate_record(NULL::public.objects, p_listing)
    ON CONFLICT DO NOTHING;
    SELECT * INTO object FROM public.objects WHERE krisha_id = p_krisha_id ORDER BY id LIMIT 1;
  END IF;
  IF NOT FOUND THEN RETURN NULL; END IF;
  RETURN jsonb_build_object('title', object.title, 'owner_id', object.owner_id);
END;
$$;
REVOKE EXECUTE ON FUNCTION public.remember_crm_krisha_listing(bigint,jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.remember_crm_krisha_listing(bigint,jsonb) TO service_role;

-- =====================================================================
-- supabase-crm-record-access.sql
-- =====================================================================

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

-- Справочники, профили и каталог на новой базе получают те же правила чтения,
-- которыми пользуются API уведомлений, справочников и каталога.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['objects','profiles','districts','residential_complexes'] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS crm_reference_read ON public.%I', t);
    EXECUTE format('CREATE POLICY crm_reference_read ON public.%I FOR SELECT TO authenticated USING (true)', t);
    IF t <> 'profiles' THEN
      EXECUTE format('GRANT SELECT ON public.%I TO authenticated', t);
    END IF;
    IF t IN ('districts','residential_complexes') THEN
      EXECUTE format('DROP POLICY IF EXISTS crm_reference_manage ON public.%I', t);
      EXECUTE format('CREATE POLICY crm_reference_manage ON public.%I FOR ALL TO authenticated USING ((SELECT public.is_admin())) WITH CHECK ((SELECT public.is_admin()))', t);
      EXECUTE format('GRANT INSERT, DELETE ON public.%I TO authenticated', t);
    END IF;
  END LOOP;
END $$;
ALTER TABLE public.profile_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lists ENABLE ROW LEVEL SECURITY;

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
    INSERT INTO storage.buckets (id, name, public) VALUES
      ('property-images','property-images',true),
      ('attachments','attachments',false), ('deal-documents','deal-documents',false)
    ON CONFLICT (id) DO NOTHING;
    UPDATE storage.buckets SET public = false WHERE id IN ('attachments','deal-documents');
  END IF;
  FOR p IN SELECT policyname FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects'
    AND policyname IN ('public read','auth insert','auth update','auth delete','crm_storage_public_read',
      'crm_storage_private_auth_read','crm_storage_auth_write','crm_storage_auth_update','crm_storage_auth_delete',
      'crm_public_images','crm_owned_upload','crm_owned_remove',
      'Public read attachments','Auth upload attachments','Auth delete attachments')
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

-- =====================================================================
-- supabase-crm-insights.sql
-- =====================================================================

ALTER TABLE public.deals_kvartiry ADD COLUMN IF NOT EXISTS expenses numeric CHECK (expenses >= 0);
ALTER TABLE public.deals_pomescheniya ADD COLUMN IF NOT EXISTS expenses numeric CHECK (expenses >= 0);
ALTER TABLE public.deals_zemlya ADD COLUMN IF NOT EXISTS expenses numeric CHECK (expenses >= 0);

CREATE TABLE IF NOT EXISTS public.crm_object_price_events (
  id bigint GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
  entity_table text NOT NULL,
  entity_id text NOT NULL,
  direction text,
  old_price numeric,
  new_price numeric,
  created_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.crm_object_price_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_object_price_events FROM PUBLIC, anon, authenticated;
GRANT ALL ON public.crm_object_price_events TO service_role;
CREATE INDEX IF NOT EXISTS crm_object_price_events_date_idx ON public.crm_object_price_events(created_at);

CREATE OR REPLACE FUNCTION public.crm_record_price_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.price IS DISTINCT FROM OLD.price THEN
    INSERT INTO public.crm_object_price_events(entity_table,entity_id,direction,old_price,new_price)
      VALUES (TG_TABLE_NAME,NEW.id::text,
        CASE WHEN NEW.deal_type IN ('arenda','Аренда') THEN 'arenda' WHEN NEW.deal_type IN ('pokupka','Продажа') THEN 'pokupka' END,
        OLD.price,NEW.price);
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.crm_record_price_change() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS crm_price_event ON public.properties;
DROP TRIGGER IF EXISTS crm_price_event ON public.objects;
CREATE TRIGGER crm_price_event AFTER UPDATE OF price ON public.properties FOR EACH ROW EXECUTE FUNCTION public.crm_record_price_change();
CREATE TRIGGER crm_price_event AFTER UPDATE OF price ON public.objects FOR EACH ROW EXECUTE FUNCTION public.crm_record_price_change();

CREATE OR REPLACE FUNCTION public.crm_metric_time(raw text)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path = public, pg_temp
AS $$
BEGIN
  IF raw ~ '^\d{4}-\d{2}-\d{2}([T ].*)?$' THEN
    RETURN raw::timestamp AT TIME ZONE 'Asia/Almaty';
  ELSIF raw ~ '^\d{1,2}\.\d{1,2}\.\d{4}' THEN
    RETURN to_date(split_part(raw,' ',1),'DD.MM.YYYY')::timestamp AT TIME ZONE 'Asia/Almaty'
      + CASE WHEN raw ~ '\d{2}:\d{2}' THEN substring(raw FROM '\d{2}:\d{2}')::interval ELSE interval '0' END;
  END IF;
  RETURN NULL;
EXCEPTION WHEN datetime_field_overflow OR invalid_datetime_format OR invalid_text_representation THEN RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_insights(p_from timestamptz, p_to timestamptz, p_category text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  a timestamptz := COALESCE(p_from, '-infinity'::timestamptz);
  b timestamptz := COALESCE(p_to, 'infinity'::timestamptz);
  result jsonb;
BEGIN
  IF NOT public.crm_can_manage() THEN RAISE EXCEPTION 'Нет доступа'; END IF;
  WITH clients AS (
    SELECT 'clients_arenda' AS tbl, id, created_at, completed, source, broker_id, archived_at FROM public.clients_arenda
      WHERE p_category IS NULL OR p_category = 'arenda'
    UNION ALL
    SELECT 'clients_prodaja', id, created_at, completed, source, broker_id, archived_at FROM public.clients_prodaja
      WHERE p_category IS NULL OR p_category = 'pokupka'
  ), deals AS (
    SELECT category, completed, amount, commission, expenses, broker_id, COALESCE(public.crm_metric_time(completion_date),created_at) AS closed_at FROM public.deals_kvartiry
    UNION ALL SELECT category, completed, amount, commission, expenses, broker_id, COALESCE(public.crm_metric_time(completion_date),created_at) FROM public.deals_pomescheniya
    UNION ALL SELECT category, completed, amount, commission, expenses, broker_id, COALESCE(public.crm_metric_time(completion_date),created_at) FROM public.deals_zemlya
  ), closed AS (
    SELECT * FROM deals WHERE completed IN ('Сделка','Завершено') AND closed_at BETWEEN a AND b
      AND (p_category IS NULL OR CASE WHEN category = 'prodaja' THEN 'pokupka' ELSE category END = p_category)
  ), links AS (
    SELECT l.* FROM public.client_objects l JOIN clients c ON c.tbl = l.client_table AND c.id = l.client_id
  ), task_dates AS (
    SELECT t.*, public.crm_metric_time(t.due_date) AS due_at FROM public.tasks t
    WHERE p_category IS NULL OR t.client_table = CASE p_category WHEN 'arenda' THEN 'clients_arenda' ELSE 'clients_prodaja' END
  ), properties AS (
    SELECT COALESCE(NULLIF(property_type,''),'Не указан') AS kind, COALESCE(NULLIF(district,''),'Не указан') AS district, 'Наши объекты' AS source
    FROM public.properties WHERE status = 'Активно' AND (p_category IS NULL OR deal_type = p_category)
    UNION ALL
    SELECT COALESCE(NULLIF(prop_type,''),'Не указан'), COALESCE(NULLIF(district,''),'Не указан'), 'Krisha.kz'
    FROM public.objects WHERE is_active AND (p_category IS NULL OR deal_type = CASE p_category WHEN 'arenda' THEN 'Аренда' ELSE 'Продажа' END)
  ), staff_events AS (
    SELECT broker_id AS profile_id, count(*) AS clients, 0::bigint AS viewings, 0::bigint AS deals, 0::numeric AS commission, 0::bigint AS overdue
      FROM clients WHERE broker_id IS NOT NULL AND created_at BETWEEN a AND b GROUP BY broker_id
    UNION ALL
    SELECT broker_id, 0, count(*), 0, 0, 0 FROM links WHERE broker_id IS NOT NULL AND viewed_at BETWEEN a AND b GROUP BY broker_id
    UNION ALL
    SELECT broker_id, 0, 0, count(*), COALESCE(sum(commission),0), 0 FROM closed WHERE broker_id IS NOT NULL GROUP BY broker_id
    UNION ALL
    SELECT assignee.assignee_id, 0, 0, 0, 0, count(*)
      FROM task_dates t JOIN public.task_assignees assignee ON assignee.task_id = t.id
      WHERE t.status <> 'Завершено' AND t.due_at < now() GROUP BY assignee.assignee_id
  )
  SELECT jsonb_build_object(
    'clients', (SELECT jsonb_build_object('new',count(*) FILTER (WHERE created_at BETWEEN a AND b),
      'active',count(*) FILTER (WHERE archived_at IS NULL AND COALESCE(completed,'') NOT IN ('Сделка завершена','Закрыт без сделки','Приостановлен','Заморожен')),
      'converted',count(*) FILTER (WHERE created_at BETWEEN a AND b AND completed = 'Сделка завершена')) FROM clients),
    'sources', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC, x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(btrim(source),''),'Не указан') label,count(*) FROM clients WHERE created_at BETWEEN a AND b GROUP BY 1 ORDER BY count(*) DESC LIMIT 30
    ) x),
    'funnel', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC, x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(completed,''),'Без статуса') label,count(*) FROM clients WHERE archived_at IS NULL GROUP BY 1
    ) x),
    'properties', (SELECT count(*) FROM properties),
    'propertySources', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT source label,count(*) FROM properties GROUP BY 1
    ) x),
    'propertyTypes', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT kind label,count(*) FROM properties GROUP BY 1
    ) x),
    'districts', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT district label,count(*) FROM properties GROUP BY 1 ORDER BY count(*) DESC LIMIT 8
    ) x),
    'priceChanges', (SELECT jsonb_build_object('raised', count(*) FILTER (WHERE new_price > old_price),
      'lowered', count(*) FILTER (WHERE new_price < old_price)) FROM public.crm_object_price_events
      WHERE created_at BETWEEN a AND b AND (p_category IS NULL OR direction = p_category)),
    'tasks', (SELECT jsonb_build_object('done',count(*) FILTER (WHERE completed_at BETWEEN a AND b),
      'overdue',count(*) FILTER (WHERE status <> 'Завершено' AND due_at < now()),
      'hours',avg(EXTRACT(epoch FROM (completed_at - created_at)) / 3600) FILTER (WHERE completed_at BETWEEN a AND b AND completed_at >= created_at)) FROM task_dates),
    'workload', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(btrim(concat_ws(' ', p.first_name, p.last_name)),''),NULLIF(p.full_name,''),p.username,'Без имени') label,
        count(*), count(*) FILTER (WHERE t.due_at < now()) overdue
      FROM task_dates t JOIN public.task_assignees assignee ON assignee.task_id = t.id
      JOIN public.profiles p ON p.id = assignee.assignee_id WHERE t.status <> 'Завершено'
      GROUP BY p.id ORDER BY count(*) DESC LIMIT 12
    ) x),
    'staff', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.deals DESC,x.clients DESC,x.label),'[]') FROM (
      SELECT p.id, COALESCE(NULLIF(btrim(concat_ws(' ', p.first_name, p.last_name)),''),NULLIF(p.full_name,''),p.username,'Без имени') label,
        sum(e.clients) clients, sum(e.viewings) viewings, sum(e.deals) deals, sum(e.commission) commission, sum(e.overdue) overdue
      FROM staff_events e JOIN public.profiles p ON p.id = e.profile_id GROUP BY p.id
    ) x),
    'viewings', (SELECT jsonb_build_object('sent',count(*) FILTER (WHERE sent_at BETWEEN a AND b),
      'viewed',count(*) FILTER (WHERE viewed_at BETWEEN a AND b),
      'rejected',count(*) FILTER (WHERE status = 'rejected')) FROM links),
    'reasons', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(btrim(rejection_reason),''),'Не указана') label,count(*) FROM links
        WHERE status = 'rejected' GROUP BY 1 ORDER BY count(*) DESC LIMIT 8
    ) x),
    'finance', (SELECT jsonb_build_object('turnover',COALESCE(sum(amount),0),'commission',COALESCE(sum(commission),0),
      'deals', count(*), 'withExpenses',count(expenses),'expenses', sum(expenses),
      'profit',sum(COALESCE(commission,0) - expenses)) FROM closed)
  ) INTO result;
  RETURN result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.crm_insights(timestamptz,timestamptz,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_insights(timestamptz,timestamptz,text) TO authenticated;

-- Колонки для чтения в браузере. Номера телефонов клиентов и секреты
-- профилей остаются доступны серверу через предусмотренные приложением пути.
DO $$
DECLARE
  table_name text;
  allowed_columns text;
  restricted_columns text;
  private_names text[];
  fn record;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['clients_arenda', 'clients_prodaja', 'profiles'] LOOP
    private_names := CASE WHEN table_name = 'profiles' THEN ARRAY['password_enc','pin'] ELSE ARRAY['phone'] END;
    SELECT
      string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) FILTER (WHERE a.attname <> ALL (private_names)),
      string_agg(quote_ident(a.attname), ', ' ORDER BY a.attnum) FILTER (WHERE a.attname = ANY (private_names))
    INTO allowed_columns, restricted_columns
    FROM pg_attribute a
    WHERE a.attrelid = to_regclass(format('public.%I', table_name)) AND a.attnum > 0 AND NOT a.attisdropped;

    EXECUTE format('REVOKE SELECT ON public.%I FROM PUBLIC, anon, authenticated', table_name);
    IF restricted_columns IS NOT NULL THEN
      EXECUTE format('REVOKE SELECT (%s) ON public.%I FROM PUBLIC, anon, authenticated', restricted_columns, table_name);
    END IF;
    EXECUTE format('GRANT SELECT (%s) ON public.%I TO authenticated', allowed_columns, table_name);
  END LOOP;

  -- Старые RPC остаются совместимыми с сервером и закрыты для браузера.
  FOR fn IN
    SELECT p.oid::regprocedure AS signature
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname IN ('get_clients_page', 'get_clients_distincts')
  LOOP
    EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn.signature);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', fn.signature);
  END LOOP;
END $$;

-- Подтверждаем наличие каждой перенесённой карточки до фиксации изменений.
DO $$
DECLARE
  source_table text;
  missing_count bigint;
BEGIN
  FOREACH source_table IN ARRAY ARRAY['owners_kvartiry','owners_pomescheniya','owners_doma','owners_zemlya'] LOOP
    EXECUTE format('SELECT count(*) FROM public.%I src
      WHERE NOT EXISTS (SELECT 1 FROM public.owners dst WHERE dst.legacy_table = $1 AND dst.legacy_id = src.id
                        AND dst.legacy_data IS NOT NULL)', source_table) INTO missing_count USING source_table;
    IF missing_count > 0 THEN
      RAISE EXCEPTION 'В переносе собственников из % отсутствуют карточки: %', source_table, missing_count;
    END IF;
  END LOOP;
END $$;

NOTIFY pgrst, 'reload schema';
COMMIT;

SELECT 'CRM: обновление применено' AS result,
       (SELECT count(*) FROM public.owners WHERE legacy_table IS NOT NULL) AS migrated_owners,
       (SELECT count(*) FROM public.client_objects) AS client_object_links;
