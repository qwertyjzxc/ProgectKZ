BEGIN;
SET LOCAL lock_timeout = '3s';
DO $$
DECLARE item record; n bigint;
BEGIN
  FOR item IN SELECT * FROM (VALUES
    ('idx_trgm_owners_doma_phone', 'CREATE INDEX idx_trgm_owners_doma_phone ON public.owners_doma USING gin (phone gin_trgm_ops)'),
    ('idx_trgm_owners_kvartiry_address', 'CREATE INDEX idx_trgm_owners_kvartiry_address ON public.owners_kvartiry USING gin (address gin_trgm_ops)'),
    ('idx_trgm_owners_kvartiry_jk', 'CREATE INDEX idx_trgm_owners_kvartiry_jk ON public.owners_kvartiry USING gin (jk gin_trgm_ops)'),
    ('idx_trgm_owners_kvartiry_name', 'CREATE INDEX idx_trgm_owners_kvartiry_name ON public.owners_kvartiry USING gin (name gin_trgm_ops)'),
    ('idx_trgm_owners_kvartiry_phone', 'CREATE INDEX idx_trgm_owners_kvartiry_phone ON public.owners_kvartiry USING gin (phone gin_trgm_ops)'),
    ('idx_trgm_owners_pomescheniya_address', 'CREATE INDEX idx_trgm_owners_pomescheniya_address ON public.owners_pomescheniya USING gin (address gin_trgm_ops)'),
    ('idx_trgm_owners_pomescheniya_name', 'CREATE INDEX idx_trgm_owners_pomescheniya_name ON public.owners_pomescheniya USING gin (name gin_trgm_ops)'),
    ('idx_trgm_owners_pomescheniya_phone', 'CREATE INDEX idx_trgm_owners_pomescheniya_phone ON public.owners_pomescheniya USING gin (phone gin_trgm_ops)'),
    ('idx_trgm_owners_zemlya_phone', 'CREATE INDEX idx_trgm_owners_zemlya_phone ON public.owners_zemlya USING gin (phone gin_trgm_ops)')
  ) AS target(idx, ddl) LOOP
    IF to_regclass('public.' || item.idx) IS NULL THEN CONTINUE; END IF;
    IF NOT EXISTS (SELECT FROM pg_indexes i JOIN pg_stat_user_indexes s
      ON s.schemaname=i.schemaname AND s.indexrelname=i.indexname
      WHERE i.schemaname='public' AND i.indexname=item.idx AND i.indexdef=item.ddl AND s.idx_scan=0)
      THEN RAISE EXCEPTION 'Index changed: %', item.idx; END IF;
    EXECUTE format('SELECT count(*) FROM public.%I',split_part(item.idx,'_',3)||'_'||split_part(item.idx,'_',4)) INTO n;
    IF n>2 THEN RAISE EXCEPTION 'Legacy data changed'; END IF;
    EXECUTE format('DROP INDEX public.%I RESTRICT',item.idx);
  END LOOP;
END $$;
COMMIT;
