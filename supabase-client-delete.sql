BEGIN;

-- Delete one explicitly confirmed card. Deals, tasks and activity history are retained.
CREATE OR REPLACE FUNCTION public.crm_delete_client(p_actor uuid, p_table text, p_id bigint)
RETURNS jsonb LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE
  target_id bigint;
  target_name text;
BEGIN
  IF public.crm_user_role(p_actor) IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Недостаточно прав' USING ERRCODE = '42501';
  END IF;
  IF p_table IS NULL OR p_table NOT IN ('clients_arenda','clients_prodaja') OR p_id IS NULL OR p_id <= 0 THEN
    RAISE EXCEPTION 'Некорректная карточка' USING ERRCODE = '22023';
  END IF;
  EXECUTE format('SELECT id, name FROM public.%I WHERE id = $1 FOR UPDATE', p_table)
    INTO target_id, target_name USING p_id;
  IF target_id IS NULL THEN
    RAISE EXCEPTION 'Клиент не найден' USING ERRCODE = 'P0002';
  END IF;
  IF EXISTS (SELECT 1 FROM public.deals_kvartiry WHERE client_table = p_table AND client_id = p_id)
    OR EXISTS (SELECT 1 FROM public.deals_pomescheniya WHERE client_table = p_table AND client_id = p_id)
    OR EXISTS (SELECT 1 FROM public.deals_zemlya WHERE client_table = p_table AND client_id = p_id) THEN
    RAISE EXCEPTION 'С клиентом связаны сделки. Перенесите карточку в архив.' USING ERRCODE = 'PT409';
  END IF;
  IF EXISTS (SELECT 1 FROM public.tasks WHERE (client_table = p_table AND client_id = p_id)
    OR (entity_table = p_table AND entity_id = p_id::text)) THEN
    RAISE EXCEPTION 'У клиента есть связанные задачи. Сначала удалите связь с задачами или перенесите клиента в архив.' USING ERRCODE = 'PT409';
  END IF;
  DELETE FROM public.client_objects WHERE client_table = p_table AND client_id = p_id;
  DELETE FROM public.crm_record_grants WHERE entity_table = p_table AND entity_id = p_id::text;
  EXECUTE format('DELETE FROM public.%I WHERE id = $1 RETURNING id', p_table) INTO STRICT target_id USING p_id;
  RETURN jsonb_build_object('id', target_id, 'name', target_name);
END $$;
REVOKE EXECUTE ON FUNCTION public.crm_delete_client(uuid,text,bigint) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.crm_delete_client(uuid,text,bigint) TO service_role;
NOTIFY pgrst, 'reload schema';
COMMIT;
