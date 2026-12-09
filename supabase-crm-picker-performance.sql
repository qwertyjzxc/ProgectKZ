BEGIN;
SET LOCAL search_path = public, extensions, pg_temp;
SET LOCAL lock_timeout = '5s';

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- The picker searches title, address and complex together. The first two
-- indexes are installed by supabase-crm-performance.sql.
CREATE INDEX IF NOT EXISTS idx_trgm_objects_complex_name
  ON public.objects USING gin (complex_name gin_trgm_ops);

CREATE INDEX IF NOT EXISTS objects_picker_recent_idx
  ON public.objects (created_at DESC NULLS LAST, id DESC)
  WHERE is_active IS NOT NULL;

COMMIT;
