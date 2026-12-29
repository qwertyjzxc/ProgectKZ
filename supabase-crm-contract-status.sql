-- Only the live status field. Never rewrite signed files, numbers, logs or snapshots.
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE OR REPLACE FUNCTION public.crm_contract_status_value(raw text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE WHEN lower(btrim(coalesce(raw,''), E' \t\n\r' || chr(160) || chr(8239)))
    IN ('','не указан','не указано','не указана','неподписан')
    THEN 'Не подписан' ELSE raw END
$$;
CREATE OR REPLACE FUNCTION public.crm_fill_contract_status()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.contract_status := public.crm_contract_status_value(NEW.contract_status);
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.crm_fill_contract_status() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE t text; affected bigint;
BEGIN
  FOREACH t IN ARRAY ARRAY['clients_arenda','clients_prodaja','deals_kvartiry','deals_pomescheniya','deals_zemlya'] LOOP
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN contract_status SET DEFAULT %L',t,'Не подписан');
    EXECUTE format('CREATE OR REPLACE TRIGGER crm_fill_contract_status BEFORE INSERT OR UPDATE OF contract_status
      ON public.%I FOR EACH ROW EXECUTE FUNCTION public.crm_fill_contract_status()',t);
    EXECUTE format('UPDATE public.%I SET contract_status = %L
      WHERE contract_status IS DISTINCT FROM public.crm_contract_status_value(contract_status)',t,'Не подписан');
    GET DIAGNOSTICS affected = ROW_COUNT;
    RAISE NOTICE '%: %', t, affected;
  END LOOP;
END $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
