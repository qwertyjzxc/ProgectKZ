BEGIN;
SET LOCAL lock_timeout = '1s';
CREATE INDEX IF NOT EXISTS crm_client_objects_viewing_task_idx
  ON public.client_objects (viewing_task_id);
COMMIT;
