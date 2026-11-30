-- Применить после supabase-owner-manual-object-details.sql перед выкладкой.
BEGIN;

ALTER TABLE public.objects ADD COLUMN IF NOT EXISTS published_at text;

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
      address, description, image_url, krisha_url, district, complex_name, listing_updated, published_at, is_active, last_seen_at)
    SELECT p_krisha_id, owner_id, deal_type, prop_type, title, price, price_text, rooms, area, floor,
      address, description, image_url, krisha_url, district, complex_name, listing_updated,
      left(NULLIF(btrim(published_at), ''), 100), true, now()
    FROM jsonb_populate_record(NULL::public.objects, p_listing)
    ON CONFLICT DO NOTHING;
    SELECT * INTO object FROM public.objects WHERE krisha_id = p_krisha_id ORDER BY id LIMIT 1;
  END IF;
  IF NOT FOUND THEN RETURN NULL; END IF;
  IF object.published_at IS NULL AND NULLIF(btrim(p_listing ->> 'published_at'), '') IS NOT NULL THEN
    UPDATE public.objects SET published_at = left(btrim(p_listing ->> 'published_at'), 100)
    WHERE id = object.id AND published_at IS NULL;
  END IF;
  RETURN jsonb_build_object('title', object.title, 'owner_id', object.owner_id);
END;
$$;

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
      UPDATE public.tasks SET due_date = v_task_due WHERE id = link.viewing_task_id AND status NOT IN ('Завершено','Отменена');
    END IF;
    IF p_patch ->> 'create_task' = 'true' AND (link.viewing_task_id IS NULL OR
       (link.viewing_at IS DISTINCT FROM old_link.viewing_at AND
        NOT EXISTS (SELECT 1 FROM public.tasks WHERE id = link.viewing_task_id AND status NOT IN ('Завершено','Отменена')))) THEN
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

CREATE OR REPLACE FUNCTION public.crm_metric_time(raw text)
RETURNS timestamptz LANGUAGE plpgsql STABLE SET search_path = public, pg_temp
AS $$
BEGIN
  raw := btrim(raw);
  IF raw ~ '^\d{4}-\d{2}-\d{2}([T ].*)?$' THEN
    IF raw ~* '[T ].*(Z|[+-]\d{2}(:?\d{2})?)$' THEN
      RETURN raw::timestamptz;
    END IF;
    RETURN raw::timestamp AT TIME ZONE 'Asia/Almaty';
  ELSIF raw ~ '^\d{1,2}\.\d{1,2}\.\d{4}' THEN
    RETURN make_date(substring(raw FROM '^\d{1,2}\.\d{1,2}\.(\d{4})')::int,
      split_part(raw,'.',2)::int, split_part(raw,'.',1)::int)::timestamp AT TIME ZONE 'Asia/Almaty'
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
    SELECT 'deals_kvartiry' AS tbl, id, category, completed, amount, commission, expenses, broker_id,
      COALESCE(public.crm_metric_time(completion_date),created_at) AS closed_at FROM public.deals_kvartiry
    UNION ALL SELECT 'deals_pomescheniya', id, category, completed, amount, commission, expenses, broker_id,
      COALESCE(public.crm_metric_time(completion_date),created_at) FROM public.deals_pomescheniya
    UNION ALL SELECT 'deals_zemlya', id, category, completed, amount, commission, expenses, broker_id,
      COALESCE(public.crm_metric_time(completion_date),created_at) FROM public.deals_zemlya
  ), closed AS (
    SELECT * FROM deals WHERE completed IN ('Сделка','Завершено') AND closed_at BETWEEN a AND b
      AND (p_category IS NULL OR CASE WHEN category IN ('prodaja','pokupka') THEN 'pokupka' ELSE 'arenda' END = p_category)
  ), links AS (
    SELECT l.* FROM public.client_objects l JOIN clients c ON c.tbl = l.client_table AND c.id = l.client_id
  ), task_dates AS (
    SELECT t.*, public.crm_metric_time(t.due_date) +
      CASE WHEN btrim(t.due_date) ~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4})$'
        THEN interval '23 hours 59 minutes 59 seconds' ELSE interval '0' END AS due_at
    FROM public.tasks t
    WHERE p_category IS NULL OR t.client_table = CASE p_category WHEN 'arenda' THEN 'clients_arenda' ELSE 'clients_prodaja' END
      OR (t.entity_table = 'properties' AND EXISTS (SELECT 1 FROM public.properties p WHERE p.id::text = t.entity_id AND p.deal_type = p_category))
      OR (t.entity_table = 'objects' AND EXISTS (SELECT 1 FROM public.objects o WHERE o.krisha_id::text = t.entity_id
        AND o.deal_type = CASE p_category WHEN 'arenda' THEN 'Аренда' ELSE 'Продажа' END))
      OR EXISTS (SELECT 1 FROM deals d WHERE d.tbl = t.entity_table AND d.id::text = t.entity_id
        AND CASE WHEN d.category IN ('prodaja','pokupka') THEN 'pokupka' ELSE 'arenda' END = p_category)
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
      WHERE t.status NOT IN ('Завершено','Отменена') AND t.due_at < now() GROUP BY assignee.assignee_id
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
      'overdue',count(*) FILTER (WHERE status NOT IN ('Завершено','Отменена') AND due_at < now()),
      'hours',avg(EXTRACT(epoch FROM (completed_at - created_at)) / 3600) FILTER (WHERE completed_at BETWEEN a AND b AND completed_at >= created_at)) FROM task_dates),
    'workload', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(btrim(concat_ws(' ', p.first_name, p.last_name)),''),NULLIF(p.full_name,''),p.username,'Без имени') label,
        count(*), count(*) FILTER (WHERE t.due_at < now()) overdue
      FROM task_dates t JOIN public.task_assignees assignee ON assignee.task_id = t.id
      JOIN public.profiles p ON p.id = assignee.assignee_id WHERE t.status NOT IN ('Завершено','Отменена')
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

NOTIFY pgrst, 'reload schema';
COMMIT;
