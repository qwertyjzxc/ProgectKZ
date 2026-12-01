BEGIN;

-- Сохраняем прежние мягко удалённые карточки в архиве, доступном в интерфейсе.
UPDATE public.objects SET is_active = false
WHERE is_active IS NULL AND removed_at IS NOT NULL;

-- В старых базах krisha_id может повторяться. Проверяем новые ссылки без FK на этот столбец.
CREATE OR REPLACE FUNCTION public.lock_krisha_client_listing()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF NEW.krisha_id IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.krisha_id = OLD.krisha_id THEN RETURN NEW; END IF;
  END IF;

  PERFORM 1 FROM public.objects WHERE krisha_id = NEW.krisha_id ORDER BY id FOR KEY SHARE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Объявление Krisha.kz уже удалено' USING ERRCODE = '23503';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS client_objects_lock_krisha_listing ON public.client_objects;
CREATE TRIGGER client_objects_lock_krisha_listing
  BEFORE INSERT OR UPDATE OF krisha_id ON public.client_objects
  FOR EACH ROW EXECUTE FUNCTION public.lock_krisha_client_listing();

ALTER TABLE public.client_objects DROP CONSTRAINT IF EXISTS client_objects_krisha_listing_fkey;

CREATE OR REPLACE FUNCTION public.lock_krisha_task_listing()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  listing_ref text;
  old_ref text;
BEGIN
  listing_ref := CASE
    WHEN NEW.entity_table = 'objects' THEN NEW.entity_id
    WHEN NEW.client_table = 'objects' THEN NEW.client_id::text
  END;
  IF listing_ref IS NULL THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' THEN
    old_ref := CASE
      WHEN OLD.entity_table = 'objects' THEN OLD.entity_id
      WHEN OLD.client_table = 'objects' THEN OLD.client_id::text
    END;
    IF listing_ref = old_ref THEN RETURN NEW; END IF;
  END IF;
  IF listing_ref !~ '^[0-9]{1,16}$' THEN RAISE EXCEPTION 'Некорректный номер объявления Krisha.kz'; END IF;

  PERFORM 1 FROM public.objects WHERE krisha_id = listing_ref::bigint ORDER BY id FOR KEY SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Объявление Krisha.kz уже удалено'; END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS tasks_lock_krisha_listing ON public.tasks;
CREATE TRIGGER tasks_lock_krisha_listing
  BEFORE INSERT OR UPDATE OF entity_table, entity_id, client_table, client_id ON public.tasks
  FOR EACH ROW EXECUTE FUNCTION public.lock_krisha_task_listing();

CREATE OR REPLACE FUNCTION public.delete_crm_krisha_listing(p_id bigint, p_expected_active boolean)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  listing_title text;
BEGIN
  -- Сохранение объявления использует ту же блокировку номера.
  PERFORM pg_advisory_xact_lock(p_id);
  -- Блокируем все строки одного объявления, прежде чем проверять связи и статус.
  PERFORM 1 FROM public.objects WHERE krisha_id = p_id ORDER BY id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('status', 'missing'); END IF;
  IF p_expected_active IS NULL OR EXISTS (
    SELECT 1 FROM public.objects WHERE krisha_id = p_id AND is_active IS DISTINCT FROM p_expected_active
  ) THEN
    RETURN jsonb_build_object('status', 'changed');
  END IF;
  IF EXISTS (SELECT 1 FROM public.objects WHERE krisha_id = p_id AND crm_owner_id IS NOT NULL)
    OR EXISTS (SELECT 1 FROM public.client_objects WHERE krisha_id = p_id)
    OR EXISTS (SELECT 1 FROM public.tasks WHERE (entity_table = 'objects' AND ltrim(entity_id, '0') = p_id::text)
      OR (client_table = 'objects' AND client_id = p_id))
    OR EXISTS (SELECT 1 FROM public.deals_kvartiry WHERE object_source = 'krisha' AND ltrim(object_ref, '0') = p_id::text)
    OR EXISTS (SELECT 1 FROM public.deals_pomescheniya WHERE object_source = 'krisha' AND ltrim(object_ref, '0') = p_id::text)
    OR EXISTS (SELECT 1 FROM public.deals_zemlya WHERE object_source = 'krisha' AND ltrim(object_ref, '0') = p_id::text)
  THEN RETURN jsonb_build_object('status', 'linked'); END IF;

  SELECT title INTO listing_title FROM public.objects WHERE krisha_id = p_id ORDER BY id LIMIT 1;
  DELETE FROM public.objects WHERE krisha_id = p_id;
  RETURN jsonb_build_object('status', 'deleted', 'title', listing_title);
END;
$$;

REVOKE EXECUTE ON FUNCTION public.lock_krisha_client_listing() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.lock_krisha_task_listing() FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.delete_crm_krisha_listing(bigint, boolean) FROM PUBLIC, anon, authenticated;
REVOKE DELETE ON public.objects FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_crm_krisha_listing(bigint, boolean) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
