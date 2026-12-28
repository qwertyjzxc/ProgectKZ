-- Страница задач. Обе таблицы читаются с правами текущего пользователя и действующими RLS.
CREATE OR REPLACE FUNCTION public.crm_task_time(raw text)
RETURNS timestamptz LANGUAGE plpgsql IMMUTABLE STRICT SECURITY INVOKER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  v text := btrim(raw);
  parts text[];
BEGIN
  -- Как parseDueMs: без времени срок действует до конца дня по Алматы.
  parts := regexp_match(v, '^(\d{1,2})\.(\d{1,2})\.(\d{4})([, ]+(\d{1,2}:\d{2}(:\d{2})?))?$');
  IF parts IS NOT NULL THEN
    v := parts[3] || '-' || lpad(parts[2], 2, '0') || '-' || lpad(parts[1], 2, '0')
      || coalesce('T' || parts[5], '');
  END IF;
  IF v ~ '^\d{4}-\d{2}-\d{2}$' THEN v := v || 'T23:59:59'; END IF;
  IF v ~ '^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?$' THEN
    RETURN v::timestamp AT TIME ZONE INTERVAL '+05:00';
  ELSIF v ~* '^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}(:?\d{2})?)$' THEN
    RETURN v::timestamptz;
  END IF;
  RETURN NULL;
EXCEPTION WHEN data_exception THEN RETURN NULL;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_tasks_page(p_filters jsonb, p_offset integer, p_known jsonb)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path = pg_catalog, pg_temp AS $$
  WITH params AS (
    SELECT (now() AT TIME ZONE 'Asia/Almaty')::date AS today,
      ARRAY(SELECT x::bigint FROM jsonb_array_elements_text(p_filters->'assignees') x) AS people,
      ARRAY(SELECT x::bigint FROM jsonb_array_elements_text(p_filters->'matches') x) AS matches,
      lower(p_filters->>'q') AS q
  ), scope AS MATERIALIZED (
    SELECT t.id, t.status, t.created_at, t.priority, t.created_date,
      ref.tbl AS context_table,
      (p.q = '' OR strpos(lower(t.title), p.q) > 0 OR strpos(lower(t.client), p.q) > 0
        OR strpos(lower(t.description), p.q) > 0) AS text_match,
      public.crm_task_time(t.due_date) AS due,
      coalesce(t.status, '') NOT IN ('Завершено', 'Отменена') AS active
    FROM public.tasks t CROSS JOIN params p
    -- taskContextOf выбирает первую валидную связь, даже если заполнены обе.
    LEFT JOIN LATERAL (
      SELECT candidate.tbl, lower(candidate.link_id) AS ref_id
      FROM (VALUES (1, t.entity_table, t.entity_id), (2, t.client_table, t.client_id::text)) candidate(ord, tbl, link_id)
      WHERE CASE
        WHEN candidate.tbl = 'properties' THEN candidate.link_id ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
        WHEN candidate.tbl IN ('clients_arenda','clients_prodaja','owners','objects',
          'deals_kvartiry','deals_pomescheniya','deals_zemlya') AND candidate.link_id ~ '^[1-9][0-9]{0,15}$'
          THEN candidate.link_id::bigint <= 9007199254740991
        ELSE false END
      ORDER BY candidate.ord LIMIT 1
    ) ref ON true
    WHERE p_filters->>'table' IS NULL OR (ref.tbl = p_filters->>'table' AND ref.ref_id = p_filters->>'id')
  ), filtered AS MATERIALIZED (
    SELECT s.id, s.created_at
    FROM scope s CROSS JOIN params p
    WHERE CASE p_filters->>'status'
      WHEN '' THEN s.active
      WHEN 'Просрочено' THEN s.active AND s.due < now()
      ELSE s.status = p_filters->>'status'
    END
    AND (p_filters->>'priority' = '' OR s.priority = p_filters->>'priority')
    AND CASE p_filters->>'kind'
      WHEN '' THEN true
      WHEN 'Клиент' THEN s.context_table IN ('clients_arenda','clients_prodaja')
      WHEN 'Собственник' THEN s.context_table = 'owners'
      WHEN 'Объект' THEN s.context_table IN ('properties','objects')
      WHEN 'Сделка' THEN s.context_table IN ('deals_kvartiry','deals_pomescheniya','deals_zemlya')
      ELSE false END
    AND (s.text_match OR (cardinality(p.matches) > 0 AND EXISTS (
        SELECT FROM public.task_assignees a WHERE a.task_id = s.id AND a.assignee_id = ANY(p.matches))))
    AND (cardinality(p.people) = 0 OR EXISTS (
      SELECT FROM public.task_assignees a WHERE a.task_id = s.id AND a.assignee_id = ANY(p.people)))
    AND (p_filters->>'mine' IS NULL OR EXISTS (
      SELECT FROM public.task_assignees a WHERE a.task_id = s.id AND a.assignee_id = (p_filters->>'mine')::bigint))
    AND CASE p_filters->>'due'
      WHEN '' THEN true
      WHEN 'no-date' THEN s.due IS NULL
      WHEN 'today' THEN (s.due AT TIME ZONE 'Asia/Almaty')::date = p.today
      WHEN 'tomorrow' THEN (s.due AT TIME ZONE 'Asia/Almaty')::date = p.today + 1
      WHEN 'this-week' THEN date_trunc('week', s.due AT TIME ZONE 'Asia/Almaty') = date_trunc('week', p.today::timestamp)
      ELSE false END
    AND (p_filters->>'from' IS NULL OR
      coalesce(public.crm_task_time(nullif(s.created_date,'')), s.created_at) >= (p_filters->>'from')::timestamptz)
    AND (p_filters->>'to' IS NULL OR
      coalesce(public.crm_task_time(nullif(s.created_date,'')), s.created_at) < (p_filters->>'to')::timestamptz)
  ), page AS (
    SELECT * FROM filtered ORDER BY created_at DESC, id LIMIT 80 OFFSET greatest(0,p_offset)
  ), records AS MATERIALIZED (
    SELECT p.id, p.created_at, to_jsonb(t) || jsonb_build_object('assignee_ids', ARRAY(
      SELECT a.assignee_id FROM public.task_assignees a WHERE a.task_id = p.id ORDER BY a.assignee_id
    )) AS item FROM page p JOIN public.tasks t ON t.id = p.id
  ), versions AS (
    SELECT *, md5(item::text) AS version FROM records
  )
  SELECT jsonb_build_object(
    'total', (SELECT count(*) FROM scope),
    'found', (SELECT count(*) FROM filtered),
    'counts', (SELECT jsonb_build_object('', count(*) FILTER (WHERE active),
      'Просрочено', count(*) FILTER (WHERE active AND due < now()),
      'Новая', count(*) FILTER (WHERE status = 'Новая'),
      'В работе', count(*) FILTER (WHERE status = 'В работе'),
      'Запланировано', count(*) FILTER (WHERE status = 'Запланировано'),
      'Завершено', count(*) FILTER (WHERE status = 'Завершено'),
      'Отменена', count(*) FILTER (WHERE status = 'Отменена')) FROM scope),
    'rows', coalesce((SELECT jsonb_agg(jsonb_build_object('id', id, 'version', version,
      'item', CASE WHEN p_known->>id::text IS DISTINCT FROM version THEN item END)
      ORDER BY created_at DESC, id) FROM versions), '[]'::jsonb)
  );
$$;

REVOKE ALL ON FUNCTION public.crm_task_time(text), public.crm_tasks_page(jsonb,integer,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_task_time(text), public.crm_tasks_page(jsonb,integer,jsonb) TO authenticated;
