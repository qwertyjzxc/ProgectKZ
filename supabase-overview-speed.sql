-- Requires PostgreSQL 15+ and crm_metric_time from supabase-crm-analytics-working-data.sql.
BEGIN;

-- Keep the caller's RLS and use the exact same reporting date as crm_insights.
DO $$
DECLARE
  source_table text;
  view_name text;
BEGIN
  FOREACH source_table IN ARRAY ARRAY['deals_kvartiry', 'deals_pomescheniya', 'deals_zemlya']
  LOOP
    view_name := 'crm_report_' || source_table;
    EXECUTE format(
      'CREATE OR REPLACE VIEW public.%I WITH (security_invoker = true) AS
       SELECT d.id, d.name, d.client, d.amount, d.commission, d.expenses,
              d.completed, d.category, d.client_table, d.client_id, d.completion_date,
              d.created_at, d.broker, d.type, d.commission_split,
              COALESCE(public.crm_metric_time(d.completion_date), d.created_at) AS report_at
       FROM public.%I d', view_name, source_table
    );
    EXECUTE format('REVOKE ALL ON public.%I FROM PUBLIC, anon, authenticated', view_name);
    EXECUTE format('GRANT SELECT ON public.%I TO authenticated, service_role', view_name);
  END LOOP;
END;
$$;

CREATE INDEX IF NOT EXISTS crm_recent_activity_idx ON public.client_activity (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS crm_active_tasks_idx ON public.tasks (id)
  WHERE status IS NULL OR status NOT IN ('Завершено', 'Отменена');

NOTIFY pgrst, 'reload schema';
COMMIT;
