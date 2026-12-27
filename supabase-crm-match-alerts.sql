BEGIN;

-- Только ключи пар и цены. Контакты и адреса в снимок не попадают.
CREATE TABLE IF NOT EXISTS public.crm_match_alert_state (
  profile_id bigint PRIMARY KEY REFERENCES public.profiles(id) ON DELETE CASCADE,
  version bigint NOT NULL DEFAULT 0,
  revision jsonb NOT NULL DEFAULT '{}',
  threshold integer NOT NULL,
  prices jsonb NOT NULL DEFAULT '{}',
  scanned_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE public.crm_match_alert_state ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.crm_match_alert_state FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.crm_match_alert_state TO service_role;

-- Счётчики записей позволяют пропустить загрузку каталогов в часы без изменений.
-- При сбросе или отключении статистики остаётся периодическая пересинхронизация.
CREATE OR REPLACE FUNCTION public.crm_match_alert_scan(p_profile bigint, p_threshold integer)
RETURNS jsonb LANGUAGE plpgsql STABLE SET search_path = public, pg_temp AS $$
DECLARE
  previous public.crm_match_alert_state%ROWTYPE;
  current_revision jsonb;
BEGIN
  SELECT * INTO previous FROM public.crm_match_alert_state WHERE profile_id = p_profile;
  SELECT coalesce(jsonb_object_agg(relname, n_tup_ins + n_tup_upd + n_tup_del), '{}')
    INTO current_revision FROM pg_catalog.pg_stat_all_tables
    WHERE schemaname = 'public' AND relname IN (
      'properties', 'objects', 'clients_arenda', 'clients_prodaja', 'client_objects', 'crm_access_grants'
    );
  IF previous.threshold = p_threshold AND previous.revision = current_revision
    AND previous.scanned_at > now() - interval '30 minutes' THEN
    RETURN NULL;
  END IF;
  RETURN jsonb_build_object(
    'revision', current_revision, 'version', coalesce(previous.version, 0),
    'prices', CASE WHEN previous.threshold = p_threshold THEN previous.prices END
  );
END $$;

-- При параллельном входе на нескольких устройствах уведомления сохраняет
-- только тот запрос, который первым продвинул версию снимка.
CREATE OR REPLACE FUNCTION public.crm_match_alert_commit(
  p_profile bigint, p_version bigint, p_threshold integer, p_revision jsonb, p_prices jsonb, p_alerts jsonb
) RETURNS integer LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  inserted integer;
BEGIN
  INSERT INTO public.crm_match_alert_state(profile_id, threshold)
    VALUES (p_profile, p_threshold) ON CONFLICT DO NOTHING;
  UPDATE public.crm_match_alert_state
    SET version = version + 1, revision = p_revision, prices = p_prices,
        scanned_at = now(), threshold = p_threshold
    WHERE profile_id = p_profile AND version = p_version;
  IF NOT FOUND THEN RETURN 0; END IF;
  INSERT INTO public.notifications(profile_id, type, message, related_to, related_id)
    SELECT p_profile, 'match', alert.message, alert.related_to, alert.related_id
    FROM jsonb_to_recordset(p_alerts) AS alert(message text, related_to text, related_id bigint);
  GET DIAGNOSTICS inserted = ROW_COUNT;
  RETURN inserted;
END $$;

REVOKE ALL ON FUNCTION public.crm_match_alert_scan(bigint, integer),
  public.crm_match_alert_commit(bigint, bigint, integer, jsonb, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_match_alert_scan(bigint, integer),
  public.crm_match_alert_commit(bigint, bigint, integer, jsonb, jsonb, jsonb) TO service_role;
COMMIT;
