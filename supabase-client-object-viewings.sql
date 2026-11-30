BEGIN;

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
NOTIFY pgrst, 'reload schema';
COMMIT;
