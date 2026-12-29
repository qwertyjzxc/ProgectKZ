-- Diagnostic only. A zero scan count since a reset is not evidence of obsolescence.
WITH contracts AS (
  SELECT 'clients_arenda' AS tbl,contract_status FROM public.clients_arenda
  UNION ALL SELECT 'clients_prodaja',contract_status FROM public.clients_prodaja
  UNION ALL SELECT 'deals_kvartiry',contract_status FROM public.deals_kvartiry
  UNION ALL SELECT 'deals_pomescheniya',contract_status FROM public.deals_pomescheniya
  UNION ALL SELECT 'deals_zemlya',contract_status FROM public.deals_zemlya
), counts AS (
  SELECT tbl, contract_status, count(*) AS records FROM contracts GROUP BY 1,2
), tables AS (
  SELECT s.relname,s.n_live_tup,s.seq_scan,s.idx_scan,pg_total_relation_size(s.relid) AS bytes,
    (SELECT count(*) FROM pg_constraint WHERE confrelid=s.relid) AS incoming_keys,
    (SELECT count(*) FROM pg_depend WHERE refclassid='pg_class'::regclass
      AND refobjid=s.relid AND deptype='n') AS dependencies,
    (SELECT array_agg(p.proname) FROM pg_proc p WHERE p.pronamespace='public'::regnamespace
      AND strpos(lower(p.prosrc),lower(s.relname))>0) AS function_mentions
  FROM pg_stat_user_tables s WHERE s.schemaname='public'
), indices AS (
  SELECT s.relname,s.indexrelname,s.idx_scan,pg_relation_size(i.indexrelid) AS bytes,
    substr(pg_get_indexdef(i.indexrelid),strpos(pg_get_indexdef(i.indexrelid),' USING ')) AS definition
  FROM pg_index i JOIN pg_stat_user_indexes s ON s.indexrelid=i.indexrelid
  WHERE s.schemaname='public' AND NOT i.indisunique AND NOT i.indisprimary
    AND NOT i.indisreplident AND NOT i.indisclustered AND NOT i.indisexclusion
    AND i.indisvalid AND i.indisready
), candidates AS (
  SELECT *,count(*) OVER (PARTITION BY relname,definition) AS copies FROM indices
), routines AS (
  SELECT p.oid::regprocedure::text AS signature,
    (SELECT count(*) FROM pg_trigger WHERE tgfoid=p.oid) AS triggers,
    (SELECT count(*) FROM pg_depend WHERE refclassid='pg_proc'::regclass AND refobjid=p.oid) AS dependencies
  FROM pg_proc p WHERE p.pronamespace='public'::regnamespace AND p.proname LIKE 'crm_%'
)
SELECT jsonb_build_object(
  'stats_since',(SELECT stats_reset FROM pg_stat_database WHERE datname=current_database()),
  'contracts',(SELECT jsonb_agg(c) FROM counts c),
  'tables',(SELECT jsonb_agg(t) FROM tables t),
  'indexes_to_review',(SELECT jsonb_agg(i) FROM candidates i WHERE i.copies>1 OR i.idx_scan=0),
  'routines',(SELECT jsonb_agg(r) FROM routines r)
) AS inventory;
