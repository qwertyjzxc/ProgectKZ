-- Apply after supabase-crm-linked-deals.sql.
BEGIN;

ALTER TABLE public.properties ADD COLUMN IF NOT EXISTS crm_rental_id uuid;
ALTER TABLE public.objects ADD COLUMN IF NOT EXISTS crm_rental_id uuid;

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['deals_kvartiry', 'deals_pomescheniya', 'deals_zemlya'] LOOP
    EXECUTE format('ALTER TABLE public.%I
      ADD COLUMN IF NOT EXISTS rental_start_date date, ADD COLUMN IF NOT EXISTS rental_end_date date,
      ADD COLUMN IF NOT EXISTS rental_id uuid, ADD COLUMN IF NOT EXISTS rental_released_at timestamptz', table_name);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (rental_end_date)
      WHERE rental_id IS NOT NULL AND rental_released_at IS NULL', table_name || '_rental_expiry_idx', table_name);
  END LOOP;
END;
$$;

-- A manual change of availability detaches the old lease; an expiry job can
-- release only the rental that still holds the object.
CREATE OR REPLACE FUNCTION public.crm_clear_rental_on_status_change() RETURNS trigger
LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_TABLE_NAME = 'properties' THEN
    IF OLD.status IS DISTINCT FROM NEW.status THEN NEW.crm_rental_id := NULL; END IF;
  ELSE
    IF OLD.crm_deal_status IS DISTINCT FROM NEW.crm_deal_status THEN NEW.crm_rental_id := NULL; END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS crm_clear_rental_on_status_change ON public.properties;
CREATE TRIGGER crm_clear_rental_on_status_change BEFORE UPDATE OF status ON public.properties
  FOR EACH ROW EXECUTE FUNCTION public.crm_clear_rental_on_status_change();
DROP TRIGGER IF EXISTS crm_clear_rental_on_status_change ON public.objects;
CREATE TRIGGER crm_clear_rental_on_status_change BEFORE UPDATE OF crm_deal_status ON public.objects
  FOR EACH ROW EXECUTE FUNCTION public.crm_clear_rental_on_status_change();

CREATE OR REPLACE FUNCTION public.crm_release_rental_object(p_source text, p_ref text, p_rental_id uuid)
RETURNS void LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF p_source = 'INTERNAL' AND p_ref ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
    UPDATE public.properties SET status = 'Активно', crm_rental_id = NULL
      WHERE id = p_ref::uuid AND status = 'Сдано' AND crm_rental_id = p_rental_id;
  ELSIF p_source IN ('KRISHA_OWN', 'KRISHA_MARKET') AND p_ref ~ '^[1-9][0-9]{0,15}$' THEN
    UPDATE public.objects SET crm_deal_status = 'available', crm_rental_id = NULL
      WHERE krisha_id = p_ref::bigint AND crm_deal_status = 'rented' AND crm_rental_id = p_rental_id;
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_record_rental_dates() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  today date := (now() AT TIME ZONE 'Asia/Almaty')::date;
  property_found boolean;
BEGIN
  IF (NEW.rental_start_date, NEW.rental_end_date) IS NOT DISTINCT FROM
     (OLD.rental_start_date, OLD.rental_end_date) THEN RETURN NEW; END IF;
  IF public.crm_catalog_direction(NEW.category) IS DISTINCT FROM 'arenda'
      OR COALESCE(NEW.completed, '') NOT IN ('Сделка', 'Завершено') THEN
    RAISE EXCEPTION 'Даты аренды можно указать после завершения сделки по аренде';
  END IF;
  IF NEW.rental_start_date IS NULL OR NEW.rental_end_date IS NULL OR NEW.rental_end_date < NEW.rental_start_date
    OR NOT isfinite(NEW.rental_start_date) OR NOT isfinite(NEW.rental_end_date) THEN
    RAISE EXCEPTION 'Укажите корректные даты начала и окончания аренды';
  END IF;

  IF OLD.rental_id IS NOT NULL THEN
    IF OLD.rental_released_at IS NOT NULL OR OLD.rental_end_date < today THEN
      RAISE EXCEPTION 'Срок аренды уже истёк. Оформите новую сделку';
    END IF;
    IF NEW.rental_start_date IS DISTINCT FROM OLD.rental_start_date OR NEW.rental_end_date <= OLD.rental_end_date THEN
      RAISE EXCEPTION 'Новая дата окончания должна быть позднее текущей';
    END IF;
  END IF;
  NEW.rental_id := COALESCE(OLD.rental_id, gen_random_uuid());
  IF NEW.object_source = 'INTERNAL' AND NEW.object_ref ~* '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' THEN
    UPDATE public.properties SET crm_rental_id = NEW.rental_id
      WHERE id = NEW.object_ref::uuid AND status = 'Сдано' AND crm_rental_id IS NOT DISTINCT FROM OLD.rental_id
      RETURNING true INTO property_found;
  ELSIF NEW.object_source IN ('KRISHA_OWN', 'KRISHA_MARKET') AND NEW.object_ref ~ '^[1-9][0-9]{0,15}$' THEN
    UPDATE public.objects SET crm_rental_id = NEW.rental_id
      WHERE krisha_id = NEW.object_ref::bigint AND crm_deal_status = 'rented'
        AND crm_rental_id IS NOT DISTINCT FROM OLD.rental_id
      RETURNING true INTO property_found;
  END IF;
  IF property_found IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Объект уже освободился, занят другой сделкой или недоступен';
  END IF;
  IF NEW.rental_end_date < today THEN
    PERFORM public.crm_release_rental_object(NEW.object_source, NEW.object_ref, NEW.rental_id);
    NEW.rental_released_at := now();
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['deals_kvartiry', 'deals_pomescheniya', 'deals_zemlya'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS crm_record_rental_dates ON public.%I', table_name);
    -- Runs after the linked-deal trigger when the status and dates change together.
    EXECUTE format('CREATE TRIGGER crm_record_rental_dates BEFORE UPDATE OF rental_start_date, rental_end_date
      ON public.%I FOR EACH ROW EXECUTE FUNCTION public.crm_record_rental_dates()', table_name);
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_complete_deal_with_rental(
  p_client_table text, p_client_id bigint, p_key uuid, p_actor uuid, p_own_krisha_profile bigint, p_input jsonb
) RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE result jsonb;
BEGIN
  result := public.complete_client_deal(p_client_table, p_client_id, p_key, p_actor, p_own_krisha_profile,
    p_input - ARRAY['rental_start_date', 'rental_end_date']);
  IF p_client_table = 'clients_arenda' AND NOT (result ->> 'replayed')::boolean THEN
    IF p_input ->> 'rental_start_date' IS NULL OR p_input ->> 'rental_end_date' IS NULL THEN
      RAISE EXCEPTION 'Укажите даты начала и окончания аренды';
    END IF;
    EXECUTE format('UPDATE public.%I SET rental_start_date = $1, rental_end_date = $2 WHERE id = $3', result ->> 'table')
      USING (p_input ->> 'rental_start_date')::date, (p_input ->> 'rental_end_date')::date, (result ->> 'id')::bigint;
  END IF;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_change_deal_rental(
  p_table text, p_id bigint, p_start date, p_end date, p_expected_end date
) RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE result jsonb;
BEGIN
  IF p_table IS NULL OR p_table NOT IN ('deals_kvartiry', 'deals_pomescheniya', 'deals_zemlya') THEN
    RAISE EXCEPTION 'Укажите тип сделки';
  END IF;
  IF p_end IS NULL OR (p_expected_end IS NULL AND p_start IS NULL) OR p_end <= p_expected_end THEN
    RAISE EXCEPTION 'Укажите новый срок аренды';
  END IF;
  EXECUTE format('UPDATE public.%I d SET rental_start_date = coalesce(rental_start_date, $1), rental_end_date = $2
    WHERE id = $3 AND rental_end_date IS NOT DISTINCT FROM $4
    RETURNING jsonb_build_object(''name'', name, ''rental_start_date'', rental_start_date, ''rental_end_date'', rental_end_date,
      ''rental_released_at'', rental_released_at)', p_table)
    INTO result USING p_start, p_end, p_id, p_expected_end;
  IF result IS NULL THEN RAISE EXCEPTION 'Даты сделки уже изменились. Откройте сделку заново'; END IF;
  RETURN result;
END;
$$;

CREATE OR REPLACE FUNCTION public.crm_expire_deal_rentals() RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  table_name text;
  rental record;
  finished integer := 0;
  today date := (now() AT TIME ZONE 'Asia/Almaty')::date;
BEGIN
  FOREACH table_name IN ARRAY ARRAY['deals_kvartiry', 'deals_pomescheniya', 'deals_zemlya'] LOOP
    FOR rental IN EXECUTE format('SELECT id, object_source, object_ref, rental_id FROM public.%I
      WHERE rental_id IS NOT NULL AND rental_released_at IS NULL AND rental_end_date < $1
      ORDER BY rental_end_date, id LIMIT 200 FOR UPDATE SKIP LOCKED', table_name) USING today
    LOOP
      PERFORM public.crm_release_rental_object(rental.object_source, rental.object_ref, rental.rental_id);
      EXECUTE format('UPDATE public.%I SET rental_released_at = now() WHERE id = $1', table_name) USING rental.id;
      finished := finished + 1;
    END LOOP;
  END LOOP;
  RETURN finished;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.crm_clear_rental_on_status_change(), public.crm_release_rental_object(text,text,uuid),
  public.crm_record_rental_dates(), public.crm_complete_deal_with_rental(text,bigint,uuid,uuid,bigint,jsonb),
  public.crm_change_deal_rental(text,bigint,date,date,date), public.crm_expire_deal_rentals() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_complete_deal_with_rental(text,bigint,uuid,uuid,bigint,jsonb),
  public.crm_change_deal_rental(text,bigint,date,date,date), public.crm_expire_deal_rentals() TO service_role;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
    CREATE EXTENSION IF NOT EXISTS pg_cron;
    PERFORM cron.schedule('crm-expire-deal-rentals', '* * * * *', 'SELECT public.crm_expire_deal_rentals();');
  END IF;
END;
$$;
NOTIFY pgrst, 'reload schema';
COMMIT;
