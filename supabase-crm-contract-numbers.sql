-- One sequence per direction. Never reuse numbers after an edit or deletion.
BEGIN;
SET LOCAL lock_timeout = '4s';

CREATE TABLE IF NOT EXISTS public.crm_contract_numbers (
  direction text NOT NULL CHECK (direction IN ('arenda','pokupka')),
  serial_no bigint NOT NULL CHECK (serial_no > 0),
  holder text NOT NULL,
  claimed_tx bigint NOT NULL DEFAULT txid_current(),
  PRIMARY KEY (direction, serial_no)
);
ALTER TABLE public.crm_contract_numbers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_contract_numbers FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.crm_contract_numbers TO service_role;

-- Short bare numbers and the numeric prefix of №0710/ДА174/2026 belong
-- to the main series. Legacy codes containing a year are separate.
CREATE OR REPLACE FUNCTION public.crm_contract_serial(raw text)
RETURNS bigint LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog AS $$
  SELECT nullif(coalesce(
    substring(btrim(raw) FROM '^№[[:space:]]*([0-9]{1,12})(?:/|$)'),
    substring(btrim(raw) FROM '^([0-9]{1,4})$')
  )::bigint,0)
$$;

CREATE OR REPLACE FUNCTION public.crm_contract_direction(category text, client_table text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = pg_catalog AS $$
  SELECT CASE
    WHEN category IN ('arenda','Аренда') THEN 'arenda'
    WHEN category IN ('pokupka','prodaja','Продажа') THEN 'pokupka'
    WHEN client_table = 'clients_arenda' THEN 'arenda'
    WHEN client_table = 'clients_prodaja' THEN 'pokupka'
  END
$$;

-- Block writes during the initial import, without blocking ordinary reads.
LOCK TABLE public.clients_arenda, public.clients_prodaja, public.deals_kvartiry,
  public.deals_pomescheniya, public.deals_zemlya IN SHARE ROW EXCLUSIVE MODE;
WITH entries AS (
  SELECT 'clients_arenda' AS src,id,contract,'arenda' AS category,NULL::text AS client_table,NULL::bigint AS client_id FROM public.clients_arenda
  UNION ALL SELECT 'clients_prodaja',id,contract,'pokupka',NULL,NULL FROM public.clients_prodaja
  UNION ALL SELECT 'deals_kvartiry',id,contract,category,client_table,client_id FROM public.deals_kvartiry
  UNION ALL SELECT 'deals_pomescheniya',id,contract,category,client_table,client_id FROM public.deals_pomescheniya
  UNION ALL SELECT 'deals_zemlya',id,contract,category,client_table,client_id FROM public.deals_zemlya
), claims AS (
  SELECT public.crm_contract_direction(category,client_table) AS direction,
    public.crm_contract_serial(contract) AS serial_no,
    coalesce(client_table || ':' || client_id,src || ':' || id) AS holder
  FROM entries
)
INSERT INTO public.crm_contract_numbers(direction,serial_no,holder)
SELECT direction, serial_no, CASE WHEN count(DISTINCT holder)=1 THEN min(holder) ELSE 'legacy' END
FROM claims WHERE direction IS NOT NULL AND serial_no IS NOT NULL
GROUP BY direction,serial_no ON CONFLICT DO NOTHING;

CREATE OR REPLACE FUNCTION public.crm_claim_contract_number()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE
  series text;
  holder_key text;
  n bigint;
  last_no bigint;
  existing text;
  existing_tx bigint;
  automatic boolean := left(NEW.contract,10) = '@crm-next:';
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.contract IS NOT DISTINCT FROM OLD.contract THEN
      IF TG_TABLE_NAME IN ('clients_arenda','clients_prodaja') THEN RETURN NEW; END IF;
      IF (NEW.category,NEW.client_table,NEW.client_id) IS NOT DISTINCT FROM
         (OLD.category,OLD.client_table,OLD.client_id) THEN RETURN NEW; END IF;
    END IF;
  END IF;
  IF automatic THEN NEW.contract := substring(NEW.contract FROM 11); END IF;
  -- Preserve old long strings during seeding, but accept new manual numbers
  -- beyond 9999 in the same format as a generated number.
  IF btrim(NEW.contract) ~ '^[0-9]{5,12}$' THEN NEW.contract := '№' || btrim(NEW.contract); END IF;
  n := public.crm_contract_serial(NEW.contract);
  IF n IS NULL THEN
    IF automatic THEN RAISE EXCEPTION 'Некорректный номер договора' USING ERRCODE='PT409'; END IF;
    RETURN NEW;
  END IF;
  holder_key := TG_TABLE_NAME || ':' || NEW.id;
  IF TG_TABLE_NAME IN ('clients_arenda','clients_prodaja') THEN
    series := public.crm_contract_direction(NULL,TG_TABLE_NAME);
  ELSE
    series := public.crm_contract_direction(NEW.category,NEW.client_table);
    holder_key := coalesce(NEW.client_table || ':' || NEW.client_id,holder_key);
  END IF;
  IF series IS NULL THEN RAISE EXCEPTION 'Укажите направление сделки' USING ERRCODE='PT409'; END IF;
  PERFORM pg_advisory_xact_lock(740051, CASE series WHEN 'arenda' THEN 1 ELSE 2 END);
  SELECT coalesce(max(serial_no),0) INTO last_no FROM public.crm_contract_numbers WHERE direction=series;
  SELECT holder,claimed_tx INTO existing,existing_tx FROM public.crm_contract_numbers WHERE direction=series AND serial_no=n;
  -- A linked client and its deal (including multiple properties) may share one contract.
  IF (existing IS NOT NULL AND existing <> holder_key) OR
     (automatic AND existing IS NOT NULL AND existing_tx <> txid_current()) OR
     (automatic AND existing IS NULL AND n <> last_no + 1) THEN
    RAISE EXCEPTION 'Номер договора занят или устарел. Следующий номер №%. Нажмите «Следующий».',
      lpad((last_no+1)::text,greatest(4,length((last_no+1)::text)),'0') USING ERRCODE='PT409';
  END IF;
  IF existing IS NULL THEN
    INSERT INTO public.crm_contract_numbers(direction,serial_no,holder) VALUES(series,n,holder_key);
  END IF;
  IF NEW.contract !~ '/' THEN
    NEW.contract := '№' || lpad(n::text,greatest(4,length(n::text)),'0');
  END IF;
  IF TG_TABLE_NAME NOT IN ('clients_arenda','clients_prodaja') THEN
    IF NEW.snapshot->>'contract' LIKE '@crm-next:%' THEN
      NEW.snapshot := jsonb_set(NEW.snapshot,'{contract}',to_jsonb(NEW.contract));
    END IF;
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.crm_claim_contract_number() FROM PUBLIC, anon, authenticated;
DO $$
DECLARE tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['clients_arenda','clients_prodaja','deals_kvartiry','deals_pomescheniya','deals_zemlya'] LOOP
    EXECUTE format('CREATE OR REPLACE TRIGGER crm_claim_contract_number BEFORE INSERT OR UPDATE OF contract%s ON public.%I FOR EACH ROW EXECUTE FUNCTION public.crm_claim_contract_number()',
      CASE WHEN tbl LIKE 'deals%' THEN ', category, client_table, client_id' ELSE '' END,tbl);
  END LOOP;
END $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
