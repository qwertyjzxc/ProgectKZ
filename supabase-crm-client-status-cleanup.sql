-- Apply after supabase-crm-client-funnel.sql. Only current client statuses
-- change. Archived rows stay archived and historical events stay intact.
BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE OR REPLACE FUNCTION public.crm_normalize_client_status()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.completed := public.crm_client_funnel_status(NEW.completed);
  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER crm_normalize_client_status
  BEFORE INSERT OR UPDATE OF completed ON public.clients_arenda
  FOR EACH ROW EXECUTE FUNCTION public.crm_normalize_client_status();
CREATE OR REPLACE TRIGGER crm_normalize_client_status
  BEFORE INSERT OR UPDATE OF completed ON public.clients_prodaja
  FOR EACH ROW EXECUTE FUNCTION public.crm_normalize_client_status();

UPDATE public.clients_arenda
SET completed = public.crm_client_funnel_status(completed)
WHERE completed IS DISTINCT FROM public.crm_client_funnel_status(completed);

UPDATE public.clients_prodaja
SET completed = public.crm_client_funnel_status(completed)
WHERE completed IS DISTINCT FROM public.crm_client_funnel_status(completed);

COMMIT;
