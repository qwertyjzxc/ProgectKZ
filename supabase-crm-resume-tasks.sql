-- Срок и ответственный автозадачи синхронизируются в транзакции клиента.
BEGIN;
SET LOCAL lock_timeout = '4s';

ALTER TABLE public.tasks
  ADD COLUMN IF NOT EXISTS is_resume_task boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS resume_assignee_id bigint;

CREATE UNIQUE INDEX IF NOT EXISTS tasks_one_open_resume
  ON public.tasks (client_table, client_id)
  WHERE is_resume_task AND coalesce(status, '') NOT IN ('Завершено', 'Отменена');

CREATE OR REPLACE FUNCTION public.crm_sync_resume_task()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  client_key bigint;
  scheduled boolean := false;
  changed boolean := true;
  task_key bigint;
  assigned bigint;
  prior_assigned bigint;
  task_title text;
  task_description text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    client_key := OLD.id;
  ELSE
    client_key := NEW.id;
    scheduled := NEW.archived_at IS NULL AND NEW.completed IS NOT DISTINCT FROM 'Приостановлен'
      AND coalesce(NEW.resume_date, '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
    IF TG_OP = 'INSERT' AND NOT scheduled THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' THEN
      changed := (OLD.completed, OLD.resume_date, OLD.archived_at)
        IS DISTINCT FROM (NEW.completed, NEW.resume_date, NEW.archived_at);
      IF NOT changed AND (NOT scheduled OR (OLD.name, OLD.broker_id, OLD.broker, OLD.reason)
          IS NOT DISTINCT FROM (NEW.name, NEW.broker_id, NEW.broker, NEW.reason)) THEN
        RETURN NEW;
      END IF;
      IF NOT scheduled AND OLD.completed IS DISTINCT FROM 'Приостановлен' THEN RETURN NEW; END IF;
    END IF;
  END IF;

  -- Узнаём также старую автозадачу, созданную прежней версией API.
  SELECT t.id, t.resume_assignee_id INTO task_key, prior_assigned
    FROM public.tasks t
    WHERE t.client_table = TG_TABLE_NAME AND t.client_id = client_key
      AND coalesce(t.status, '') NOT IN ('Завершено', 'Отменена')
      AND (t.is_resume_task OR (t.title LIKE 'Связаться повторно:%'
        AND t.description LIKE 'Автозадача: клиент приостановлен%'))
    ORDER BY t.is_resume_task DESC, t.id DESC LIMIT 1 FOR UPDATE;

  IF NOT scheduled THEN
    UPDATE public.tasks SET status = 'Отменена' WHERE id = task_key;
    RETURN NULL;
  END IF;
  -- Изменение имени или брокера не должно возобновлять завершённую задачу.
  IF task_key IS NULL AND NOT changed THEN RETURN NEW; END IF;

  SELECT id INTO assigned FROM public.profiles WHERE id = NEW.broker_id AND is_active;
  IF assigned IS NULL AND NEW.broker_id IS NULL AND nullif(btrim(NEW.broker), '') IS NOT NULL THEN
    SELECT min(id) INTO assigned FROM public.profiles WHERE is_active
      AND coalesce(nullif(btrim(concat_ws(' ', first_name, last_name)), ''), full_name) = btrim(NEW.broker)
      HAVING count(*) = 1;
  END IF;
  IF assigned IS NULL THEN
    SELECT p.id INTO assigned FROM public.profiles p
      WHERE p.is_active AND (p.user_id = NEW.creator_id OR EXISTS (
        SELECT FROM public.profile_links l WHERE l.user_id = NEW.creator_id AND l.profile_id = p.id))
      ORDER BY p.id LIMIT 1;
  END IF;

  task_title := 'Связаться повторно: ' || coalesce(nullif(NEW.name, ''), 'Клиент');
  task_description := 'Автозадача: клиент приостановлен' || coalesce(' · ' || nullif(NEW.reason,''), '');
  IF task_key IS NULL THEN
    INSERT INTO public.tasks (title, client, description, due_date, priority, status, created_date,
      client_table, client_id, creator_id, is_resume_task, resume_assignee_id)
    VALUES (task_title, NEW.name, task_description, NEW.resume_date, 'Средний', 'Запланировано',
      to_char(now() AT TIME ZONE 'Asia/Almaty', 'YYYY-MM-DD"T"HH24:MI'), TG_TABLE_NAME,
      client_key, NEW.creator_id, true, assigned)
    RETURNING id INTO task_key;
  ELSE
    UPDATE public.tasks SET title = task_title, client = NEW.name,
      description = CASE WHEN description LIKE 'Автозадача: клиент приостановлен%'
        THEN task_description ELSE description END,
      due_date = NEW.resume_date, is_resume_task = true, resume_assignee_id = assigned
      WHERE id = task_key;
    IF prior_assigned IS DISTINCT FROM assigned THEN
      DELETE FROM public.task_assignees WHERE task_id = task_key AND assignee_id = prior_assigned;
    END IF;
  END IF;
  IF assigned IS NOT NULL THEN
    INSERT INTO public.task_assignees (task_id, assignee_id) VALUES (task_key, assigned)
      ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.crm_sync_resume_task() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS crm_resume_task ON public.clients_arenda;
CREATE TRIGGER crm_resume_task AFTER INSERT OR DELETE OR UPDATE OF
  completed, resume_date, archived_at, broker_id, broker, name, reason ON public.clients_arenda
  FOR EACH ROW EXECUTE FUNCTION public.crm_sync_resume_task();
DROP TRIGGER IF EXISTS crm_resume_task ON public.clients_prodaja;
CREATE TRIGGER crm_resume_task AFTER INSERT OR DELETE OR UPDATE OF
  completed, resume_date, archived_at, broker_id, broker, name, reason ON public.clients_prodaja
  FOR EACH ROW EXECUTE FUNCTION public.crm_sync_resume_task();
COMMIT;
