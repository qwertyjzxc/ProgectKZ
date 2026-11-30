-- Применить после supabase-owner-manual-object-details.sql.
BEGIN;
SET LOCAL search_path = public, extensions, pg_temp;

CREATE INDEX IF NOT EXISTS crm_activity_record_date_idx
  ON public.client_activity (client_table, client_id, created_at DESC);
CREATE INDEX IF NOT EXISTS crm_notifications_profile_date_idx
  ON public.notifications (profile_id, created_at DESC);
CREATE INDEX IF NOT EXISTS crm_notifications_unread_idx
  ON public.notifications (profile_id) WHERE is_read = false;
CREATE INDEX IF NOT EXISTS crm_owners_status_created_idx
  ON public.owners (status, created_at DESC, id DESC);

CREATE EXTENSION IF NOT EXISTS pg_trgm;

DO $$
DECLARE item text[];
BEGIN
  FOREACH item SLICE 1 IN ARRAY ARRAY[
    ['clients_arenda','name'], ['clients_arenda','phone'], ['clients_arenda','address'], ['clients_arenda','jk'], ['clients_arenda','contract'],
    ['clients_prodaja','name'], ['clients_prodaja','phone'], ['clients_prodaja','address'], ['clients_prodaja','jk'], ['clients_prodaja','contract'],
    ['owners','name'], ['owners','phone'],
    ['deals_kvartiry','name'], ['deals_kvartiry','client'], ['deals_kvartiry','phone'], ['deals_kvartiry','contract'], ['deals_kvartiry','number'],
    ['deals_pomescheniya','name'], ['deals_pomescheniya','client'], ['deals_pomescheniya','phone'], ['deals_pomescheniya','contract'], ['deals_pomescheniya','number'],
    ['deals_zemlya','name'], ['deals_zemlya','client'], ['deals_zemlya','phone'], ['deals_zemlya','contract'], ['deals_zemlya','number'],
    ['properties','title'], ['properties','address'], ['properties','complex_name'], ['properties','contract_number'],
    ['objects','title'], ['objects','address'], ['tasks','title'], ['tasks','client']
  ] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = item[1] AND column_name = item[2] AND data_type = 'text') THEN
      EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I USING gin (%I gin_trgm_ops)',
        'idx_trgm_' || item[1] || '_' || item[2], item[1], item[2]);
    END IF;
  END LOOP;
END $$;

CREATE INDEX IF NOT EXISTS crm_owners_address_idx ON public.owners
  USING gin ((COALESCE(object_details ->> 'address', legacy_data ->> 'address')) gin_trgm_ops);
CREATE INDEX IF NOT EXISTS crm_owners_legacy_address_idx ON public.owners
  USING gin ((legacy_data ->> 'address') gin_trgm_ops);
CREATE INDEX IF NOT EXISTS crm_owners_legacy_jk_idx ON public.owners
  USING gin ((legacy_data ->> 'jk') gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_objects_krisha_id ON public.objects (krisha_id);

COMMIT;
