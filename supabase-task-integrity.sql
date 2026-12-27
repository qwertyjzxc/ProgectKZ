-- После supabase-crm-upgrade.sql. Обновление задачи и состава исполнителей
-- одной транзакцией. NULL сохраняет назначения, пустой массив снимает их.
BEGIN;
CREATE OR REPLACE FUNCTION public.crm_update_task(
  p_user uuid, p_id bigint, p_patch jsonb, p_assignees bigint[], p_expected bigint[]
) RETURNS jsonb
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  original public.tasks;
  saved public.tasks;
  old_ids bigint[];
  new_ids bigint[];
BEGIN
  SELECT * INTO original FROM public.tasks WHERE id = p_id FOR UPDATE;
  IF NOT FOUND OR public.crm_has_record_access(p_user, 'tasks', p_id::text) IS NOT TRUE THEN
    RAISE EXCEPTION 'Задача не найдена или недоступна' USING ERRCODE = 'P0002';
  END IF;
  old_ids := ARRAY(SELECT assignee_id FROM public.task_assignees WHERE task_id = p_id ORDER BY assignee_id);
  new_ids := old_ids;
  IF p_assignees IS NOT NULL THEN
    IF p_expected IS NOT NULL AND old_ids IS DISTINCT FROM
        ARRAY(SELECT DISTINCT x FROM unnest(p_expected) x ORDER BY x) THEN
      RAISE EXCEPTION 'Исполнители уже изменены. Откройте задачу заново' USING ERRCODE = 'PT409';
    END IF;
    new_ids := ARRAY(SELECT DISTINCT x FROM unnest(p_assignees) x ORDER BY x);
    PERFORM id FROM public.profiles WHERE id = ANY(new_ids) AND (is_active OR id = ANY(old_ids))
      ORDER BY id FOR SHARE;
    IF EXISTS (SELECT 1 FROM unnest(new_ids) x WHERE NOT EXISTS (
      SELECT 1 FROM public.profiles WHERE id = x AND (is_active OR id = ANY(old_ids))
    )) THEN RAISE EXCEPTION 'Ответственный сотрудник не найден или отключён'; END IF;
    INSERT INTO public.task_assignees(task_id, assignee_id)
      SELECT p_id, x FROM unnest(new_ids) x WHERE NOT (x = ANY(old_ids));
    DELETE FROM public.task_assignees WHERE task_id = p_id AND NOT (assignee_id = ANY(new_ids));
  END IF;
  UPDATE public.tasks SET
    title = coalesce(p_patch->>'title', title),
    client = coalesce(p_patch->>'client', client),
    description = coalesce(p_patch->>'description', description),
    created_date = coalesce(p_patch->>'created_date', created_date),
    due_date = coalesce(p_patch->>'due_date', due_date),
    priority = coalesce(p_patch->>'priority', priority),
    status = coalesce(p_patch->>'status', status),
    completed_at = CASE
      WHEN p_patch->>'status' IS NULL OR p_patch->>'status' = status THEN completed_at
      WHEN p_patch->>'status' = 'Завершено' THEN now()
      ELSE NULL END
  WHERE id = p_id RETURNING * INTO STRICT saved;
  RETURN jsonb_build_object('original', original, 'saved', saved, 'old_ids', old_ids, 'new_ids', new_ids);
END $$;
REVOKE EXECUTE ON FUNCTION public.crm_update_task(uuid,bigint,jsonb,bigint[],bigint[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_update_task(uuid,bigint,jsonb,bigint[],bigint[]) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
