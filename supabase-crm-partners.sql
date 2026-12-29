-- Apply after supabase-crm-upgrade.sql and supabase-crm-client-archive.sql.
BEGIN;
SET LOCAL lock_timeout = '4s';
ALTER TABLE public.clients_arenda ADD COLUMN IF NOT EXISTS city text DEFAULT '';
ALTER TABLE public.clients_prodaja ADD COLUMN IF NOT EXISTS city text DEFAULT '';

CREATE TABLE IF NOT EXISTS public.crm_partners (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 250),
  partner_type text NOT NULL CHECK (length(btrim(partner_type)) BETWEEN 1 AND 150),
  phone text NOT NULL UNIQUE CHECK (phone ~ '^[+][1-9][0-9]{7,14}$'),
  source text NOT NULL DEFAULT '',
  city text NOT NULL DEFAULT '',
  terms text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  client_table text CHECK (client_table IN ('clients_arenda','clients_prodaja')),
  client_id bigint,
  created_by uuid NOT NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((client_table IS NULL) = (client_id IS NULL)),
  UNIQUE (client_table,client_id)
);
CREATE INDEX IF NOT EXISTS crm_partners_recent ON public.crm_partners(created_at DESC,id DESC);
ALTER TABLE public.crm_partners ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_partners FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT (name,partner_type,phone,source,city,terms,notes,client_table,client_id),
  UPDATE (name,partner_type,phone,source,city,terms,notes) ON public.crm_partners TO authenticated;

CREATE OR REPLACE FUNCTION public.crm_partner_staff() RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT public.crm_user_role(auth.uid()) IS NOT NULL
$$;
REVOKE EXECUTE ON FUNCTION public.crm_partner_staff() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_partner_staff() TO authenticated;
DROP POLICY IF EXISTS partners_read ON public.crm_partners;
CREATE POLICY partners_read ON public.crm_partners FOR SELECT TO authenticated
  USING ((SELECT public.crm_partner_staff()));
DROP POLICY IF EXISTS partners_insert ON public.crm_partners;
CREATE POLICY partners_insert ON public.crm_partners FOR INSERT TO authenticated
  WITH CHECK (created_by = (SELECT auth.uid()) AND (SELECT public.crm_partner_staff()));
DROP POLICY IF EXISTS partners_update ON public.crm_partners;
CREATE POLICY partners_update ON public.crm_partners FOR UPDATE TO authenticated
  USING ((SELECT public.crm_can_manage()) OR
    (created_by = (SELECT auth.uid()) AND (SELECT public.crm_partner_staff())));

CREATE OR REPLACE FUNCTION public.crm_partner_from_client() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
DECLARE eligible boolean;
BEGIN
  IF NEW.client_table IS NULL AND NEW.client_id IS NULL THEN RETURN NEW; END IF;
  IF NEW.client_table IS NULL OR NEW.client_table NOT IN ('clients_arenda','clients_prodaja')
     OR NEW.client_id IS NULL OR NOT coalesce(public.crm_has_record_access(auth.uid(),NEW.client_table,NEW.client_id::text),false) THEN
    RAISE EXCEPTION 'Нет доступа к клиенту' USING ERRCODE='42501';
  END IF;
  EXECUTE format('SELECT true FROM public.%I WHERE id = $1 AND type IN (''Помещение'',''Помещения'')
    AND completed = ''Сделка завершена'' AND archived_at IS NULL FOR SHARE', NEW.client_table)
    INTO eligible USING NEW.client_id;
  IF eligible IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Партнёром может стать только клиент коммерческого помещения с завершённой сделкой' USING ERRCODE='PT409';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.crm_partner_from_client() FROM PUBLIC, anon, authenticated;
CREATE OR REPLACE TRIGGER crm_partner_from_client BEFORE INSERT ON public.crm_partners
  FOR EACH ROW EXECUTE FUNCTION public.crm_partner_from_client();
NOTIFY pgrst, 'reload schema';
COMMIT;
