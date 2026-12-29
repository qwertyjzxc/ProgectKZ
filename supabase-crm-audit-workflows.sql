BEGIN;
SET LOCAL lock_timeout = '4s';

ALTER TABLE public.clients_arenda ADD COLUMN IF NOT EXISTS crm_version bigint NOT NULL DEFAULT 0;
ALTER TABLE public.clients_prodaja ADD COLUMN IF NOT EXISTS crm_version bigint NOT NULL DEFAULT 0;

CREATE OR REPLACE FUNCTION public.crm_client_version() RETURNS trigger
LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF coalesce(current_setting('crm.restore_contact', true), '') = TG_TABLE_NAME || ':' || NEW.id
      AND to_jsonb(NEW) = to_jsonb(OLD) THEN RETURN NEW; END IF;
  NEW.crm_version := OLD.crm_version + 1;
  RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER crm_client_version BEFORE UPDATE ON public.clients_arenda
  FOR EACH ROW EXECUTE FUNCTION public.crm_client_version();
CREATE OR REPLACE TRIGGER crm_client_version BEFORE UPDATE ON public.clients_prodaja
  FOR EACH ROW EXECUTE FUNCTION public.crm_client_version();

-- Protect both completion paths, including edits to previously open deals.
CREATE OR REPLACE FUNCTION public.crm_deal_workflow() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  active_client boolean;
  plot public.properties%ROWTYPE;
BEGIN
  IF coalesce(NEW.completed,'') NOT IN ('Сделка','Завершено') THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.completed IN ('Сделка','Завершено') THEN RETURN NEW; END IF;
  IF NEW.client_table IN ('clients_arenda','clients_prodaja') AND NEW.client_id IS NOT NULL THEN
    EXECUTE format('SELECT archived_at IS NULL FROM public.%I WHERE id = $1 FOR UPDATE', NEW.client_table)
      INTO active_client USING NEW.client_id;
    IF active_client IS FALSE THEN
      RAISE EXCEPTION 'Сначала восстановите клиента из архива' USING ERRCODE = 'PT409';
    END IF;
  END IF;
  IF NEW.type IN ('Участок','Земля') THEN
    IF NEW.object_source = 'INTERNAL' THEN
      SELECT * INTO plot FROM public.properties WHERE id = NEW.object_ref::uuid;
    END IF;
    NEW.plot_shape := coalesce(plot.plot_shape,'');
    NEW.relief := coalesce(plot.relief,'');
    NEW.restrictions := coalesce(plot.restrictions,'');
    NEW.snapshot := jsonb_set(coalesce(NEW.snapshot,'{}'::jsonb),'{object}',
      coalesce(NEW.snapshot->'object','{}'::jsonb) || jsonb_build_object(
        'plot_shape',NEW.plot_shape,'relief',NEW.relief,'restrictions',NEW.restrictions));
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.crm_deal_workflow() FROM PUBLIC, anon, authenticated;
DO $$
DECLARE deal_table text;
BEGIN
  FOREACH deal_table IN ARRAY ARRAY['deals_kvartiry','deals_pomescheniya','deals_zemlya'] LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER crm_workflow BEFORE INSERT OR UPDATE OF completed ON public.%I
      FOR EACH ROW EXECUTE FUNCTION public.crm_deal_workflow()', deal_table);
  END LOOP;
END $$;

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
  IF TG_OP = 'UPDATE' AND pg_trigger_depth() > 1 AND NEW.resume_date IS DISTINCT FROM OLD.resume_date THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'DELETE' THEN
    client_key := OLD.id;
  ELSE
    client_key := NEW.id;
    scheduled := NEW.archived_at IS NULL AND NEW.completed IS NOT DISTINCT FROM 'Приостановлен'
      AND coalesce(NEW.resume_date, '') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$';
    IF TG_OP = 'INSERT' AND NOT scheduled THEN RETURN NEW; END IF;
    IF TG_OP = 'UPDATE' THEN
      changed := coalesce(current_setting('crm.restore_contact', true),'') = TG_TABLE_NAME || ':' || NEW.id
        OR (OLD.completed, OLD.resume_date, OLD.archived_at)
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
    UPDATE public.tasks SET title = CASE WHEN title = 'Связаться повторно: ' || coalesce(nullif(OLD.name, ''), 'Клиент')
         THEN task_title ELSE title END, client = NEW.name,
      description = CASE WHEN description LIKE 'Автозадача: клиент приостановлен%'
        THEN task_description ELSE description END,
      due_date = CASE WHEN OLD.resume_date IS NOT DISTINCT FROM NEW.resume_date THEN due_date
        WHEN due_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}[T ]' THEN NEW.resume_date || substring(due_date FROM 11)
        ELSE NEW.resume_date END, is_resume_task = true, resume_assignee_id = assigned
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


CREATE OR REPLACE FUNCTION public.crm_resume_due_changed()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE new_day date;
BEGIN
  IF pg_trigger_depth() > 1 OR NEW.due_date IS NOT DISTINCT FROM OLD.due_date OR
     coalesce(NEW.status,'') IN ('Завершено','Отменена') OR
     NEW.client_table IS NULL OR NEW.client_table NOT IN ('clients_arenda','clients_prodaja') OR
     NOT (NEW.is_resume_task OR (coalesce(NEW.title,'') LIKE 'Связаться повторно:%'
       AND coalesce(NEW.description,'') LIKE 'Автозадача: клиент приостановлен%')) THEN RETURN NEW; END IF;
  new_day := (public.crm_metric_time(NEW.due_date) AT TIME ZONE 'Asia/Almaty')::date;
  IF new_day IS NULL THEN RAISE EXCEPTION 'Укажите дату повторного контакта' USING ERRCODE='PT409'; END IF;
  EXECUTE format('UPDATE public.%I SET resume_date = $1 WHERE id = $2 AND archived_at IS NULL
    AND completed = ''Приостановлен'' AND resume_date IS DISTINCT FROM $1', NEW.client_table)
    USING to_char(new_day,'YYYY-MM-DD'), NEW.client_id;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.crm_resume_due_changed() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER crm_resume_due_changed AFTER UPDATE OF due_date ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.crm_resume_due_changed();

-- Explicit recovery only. Never backfill previously processed contacts.
CREATE OR REPLACE FUNCTION public.crm_restore_contact(p_table text, p_id bigint, p_date text)
RETURNS boolean LANGUAGE plpgsql SET search_path = pg_catalog AS $$
DECLARE target_id bigint;
BEGIN
  IF p_table IS NULL OR p_table NOT IN ('clients_arenda','clients_prodaja') THEN RETURN false; END IF;
  EXECUTE format('SELECT id FROM public.%I WHERE id = $1 AND resume_date = $2 AND archived_at IS NULL
    AND completed = ''Приостановлен'' FOR UPDATE',p_table) INTO target_id USING p_id,p_date;
  IF target_id IS NULL OR EXISTS (SELECT FROM public.tasks WHERE client_table=p_table AND client_id=p_id
    AND (is_resume_task OR (title LIKE 'Связаться повторно:%' AND description LIKE 'Автозадача: клиент приостановлен%'))
    AND (coalesce(status,'') NOT IN ('Завершено','Отменена') OR left(due_date,10)=p_date)) THEN RETURN false; END IF;
  PERFORM set_config('crm.restore_contact',p_table || ':' || p_id,true);
  EXECUTE format('UPDATE public.%I SET resume_date=resume_date WHERE id=$1',p_table) USING p_id;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.crm_restore_contact(text,bigint,text) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION public.crm_restore_contact(text,bigint,text) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
