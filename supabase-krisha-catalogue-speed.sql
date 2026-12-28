-- Apply after supabase-crm-upgrade.sql (removed_at). The catalogue queries
-- use explicit NULLS LAST and a unique tie-breaker for stable page boundaries.
BEGIN;
SET LOCAL lock_timeout = '3s';

CREATE INDEX IF NOT EXISTS crm_objects_catalogue_created_idx
  ON public.objects (is_active, created_at DESC NULLS LAST, id DESC);

CREATE INDEX IF NOT EXISTS crm_objects_catalogue_removed_idx
  ON public.objects (is_active, removed_at DESC NULLS LAST, last_seen_at DESC NULLS LAST, id DESC)
  WHERE is_active = false;

COMMIT;
