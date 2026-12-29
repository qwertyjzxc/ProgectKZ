-- One-off backup only. Restore with ALTER TABLE crm_archive.clients_arenda_junk_backup_20261125 SET SCHEMA public.
BEGIN;
SET LOCAL lock_timeout = '4s';
DO $$
BEGIN
  IF to_regclass('public.clients_arenda_junk_backup_20261125') IS NULL THEN RETURN; END IF;
  LOCK TABLE public.clients_arenda_junk_backup_20261125 IN ACCESS EXCLUSIVE MODE;
  IF (SELECT count(*) FROM public.clients_arenda_junk_backup_20261125) <> 2010
    OR EXISTS (SELECT FROM pg_depend WHERE refclassid='pg_class'::regclass
      AND refobjid='public.clients_arenda_junk_backup_20261125'::regclass AND deptype='n')
    OR EXISTS (SELECT FROM pg_trigger WHERE tgrelid='public.clients_arenda_junk_backup_20261125'::regclass)
    OR EXISTS (SELECT FROM pg_publication_tables WHERE schemaname='public' AND tablename='clients_arenda_junk_backup_20261125')
    THEN RAISE EXCEPTION 'Backup has changed, review dependencies'; END IF;
  CREATE SCHEMA IF NOT EXISTS crm_archive;
  ALTER TABLE public.clients_arenda_junk_backup_20261125 SET SCHEMA crm_archive;
  REVOKE ALL ON TABLE crm_archive.clients_arenda_junk_backup_20261125 FROM PUBLIC, anon, authenticated, service_role;
END $$;
NOTIFY pgrst, 'reload schema';
COMMIT;
