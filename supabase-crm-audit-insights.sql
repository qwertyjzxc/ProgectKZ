-- Requires crm_insights v2, crm_employee_insights and dual property offers.
BEGIN;
SET LOCAL lock_timeout = '4s';

-- Compare only prices for the same direction. Changing listing type alone
-- must not create a price jump from a monthly rent to a sale amount.
CREATE OR REPLACE FUNCTION public.crm_record_price_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp
AS $$
DECLARE
  prev_direction text := public.crm_catalog_direction(OLD.deal_type);
  next_direction text := public.crm_catalog_direction(NEW.deal_type);
  prev_rent numeric;
  next_rent numeric;
BEGIN
  IF TG_TABLE_NAME = 'properties' AND (OLD.deal_type = 'both' OR NEW.deal_type = 'both') THEN
    prev_rent := CASE WHEN OLD.deal_type = 'both' THEN OLD.rental_price WHEN prev_direction = 'arenda' THEN OLD.price END;
    next_rent := CASE WHEN NEW.deal_type = 'both' THEN NEW.rental_price WHEN next_direction = 'arenda' THEN NEW.price END;
    IF prev_rent <> next_rent THEN
      INSERT INTO public.crm_object_price_events(entity_table,entity_id,direction,old_price,new_price)
        VALUES (TG_TABLE_NAME,NEW.id::text,'arenda',prev_rent,next_rent);
    END IF;
    IF OLD.deal_type = 'both' THEN prev_direction := 'pokupka'; END IF;
    IF NEW.deal_type = 'both' THEN next_direction := 'pokupka'; END IF;
  END IF;
  IF prev_direction IS NOT DISTINCT FROM next_direction AND NEW.price <> OLD.price THEN
    INSERT INTO public.crm_object_price_events(entity_table,entity_id,direction,old_price,new_price)
      VALUES (TG_TABLE_NAME,NEW.id::text,next_direction,OLD.price,NEW.price);
  END IF;
  RETURN NEW;
END $$;
REVOKE EXECUTE ON FUNCTION public.crm_record_price_change() FROM PUBLIC, anon, authenticated;
DROP TRIGGER IF EXISTS crm_price_event ON public.properties;
CREATE TRIGGER crm_price_event AFTER UPDATE OF price, rental_price, deal_type ON public.properties
  FOR EACH ROW EXECUTE FUNCTION public.crm_record_price_change();

CREATE OR REPLACE FUNCTION public.crm_insights(p_from timestamptz, p_to timestamptz, p_category text)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
SET jit = off
AS $$
DECLARE
  a timestamptz := COALESCE(p_from, '-infinity'::timestamptz);
  b timestamptz := COALESCE(p_to, 'infinity'::timestamptz);
  local_today date := (now() AT TIME ZONE 'Asia/Almaty')::date;
  result jsonb;
BEGIN
  IF NOT public.crm_can_manage() THEN RAISE EXCEPTION 'Нет доступа'; END IF;
  WITH profile_labels AS (
    SELECT id, full_name, btrim(concat_ws(' ', first_name, last_name)) AS display_name,
      COALESCE(NULLIF(btrim(concat_ws(' ', first_name, last_name)),''),NULLIF(btrim(full_name),''),username,'Без имени') AS label
    FROM public.profiles
  ), profile_names AS (
    SELECT lower(regexp_replace(btrim(alias), '\s+', ' ', 'g')) AS name_key, min(id) AS id
    FROM profile_labels p CROSS JOIN LATERAL unnest(ARRAY[p.display_name, p.full_name]) alias
    WHERE NULLIF(btrim(alias),'') IS NOT NULL GROUP BY 1 HAVING count(DISTINCT id) = 1
  ), client_base AS (
    SELECT 'clients_arenda' AS tbl, id, type, date, created_at, completed, source, broker_id, broker, archived_at FROM public.clients_arenda
      WHERE archived_at IS NULL AND (p_category IS NULL OR p_category = 'arenda')
    UNION ALL
    SELECT 'clients_prodaja', id, type, date, created_at, completed, source, broker_id, broker, archived_at FROM public.clients_prodaja
      WHERE archived_at IS NULL AND (p_category IS NULL OR p_category = 'pokupka')
  ), client_rows AS (
    -- Missing IDs are resolved in this report only. A shared alias never
    -- identifies an employee, including when a namesake has been deactivated.
    SELECT c.tbl,c.id,c.type,c.date,c.created_at,c.completed,c.source,c.archived_at,
      coalesce(c.broker_id,m.id) AS broker_id
    FROM client_base c LEFT JOIN profile_names m ON c.broker_id IS NULL
      AND m.name_key = lower(regexp_replace(btrim(c.broker), '\s+', ' ', 'g'))
  ), clients AS (
    SELECT c.*, COALESCE(public.crm_metric_time(date), created_at) AS contacted_at,
      COALESCE(completed,'') NOT IN ('Сделка завершена','Закрыт без сделки','Приостановлен','Заморожен','Заморожено') AS in_progress
    FROM client_rows c
    WHERE type IN ('Квартира','Квартиры','Дом','Дома','Земля','Помещение','Помещения')
  ), deal_rows AS (
    SELECT 'deals_kvartiry' AS tbl, id, category, completed, type, amount, commission, expenses, broker_id, broker, commission_split,
      client_table, client_id, rental_start_date, rental_end_date, rental_released_at, completion_date, created_at
    FROM public.deals_kvartiry
    UNION ALL SELECT 'deals_pomescheniya', id, category, completed, type, amount, commission, expenses, broker_id, broker, commission_split,
      client_table, client_id, rental_start_date, rental_end_date, rental_released_at, completion_date, created_at
    FROM public.deals_pomescheniya
    UNION ALL SELECT 'deals_zemlya', id, category, completed, type, amount, commission, expenses, broker_id, broker, commission_split,
      client_table, client_id, rental_start_date, rental_end_date, rental_released_at, completion_date, created_at
    FROM public.deals_zemlya
  ), deals AS (
    SELECT d.*, COALESCE(public.crm_metric_time(completion_date),created_at) AS closed_at,
      COALESCE(public.crm_catalog_direction(btrim(category)),
        CASE btrim(category) WHEN 'Аренда' THEN 'arenda' WHEN 'Продажа' THEN 'pokupka' END,
        CASE client_table WHEN 'clients_arenda' THEN 'arenda' WHEN 'clients_prodaja' THEN 'pokupka' END) AS direction
    FROM deal_rows d
  ), recorded AS (
    SELECT * FROM deals WHERE completed IN ('Сделка','Завершено')
      AND (p_category IS NULL OR direction = p_category)
  ), closed AS (
    SELECT d.*, to_char(d.closed_at AT TIME ZONE 'Asia/Almaty', 'YYYY-MM') AS month_key,
      CASE WHEN tbl = 'deals_kvartiry' THEN 'Квартиры'
           WHEN tbl = 'deals_pomescheniya' THEN 'Помещения'
           WHEN btrim(type) IN ('Дом','Дома') THEN 'Дома'
           WHEN btrim(type) IN ('Земля','Участок','Земельный участок') THEN 'Участки'
           ELSE 'Тип не указан' END AS type_label
    FROM recorded d WHERE closed_at BETWEEN a AND b
  ), linked_deals AS (
    -- One record per contact. A linked deal outside the report window still counts
    -- for withoutLinkedDeal, while conversion requires a closing day in the window.
    SELECT client_table, client_id,
      max((closed_at AT TIME ZONE 'Asia/Almaty')::date)
        FILTER (WHERE closed_at BETWEEN a AND b) AS latest_day
    FROM recorded WHERE client_table IS NOT NULL AND client_id IS NOT NULL AND closed_at IS NOT NULL
    GROUP BY client_table, client_id
  ), new_clients AS (
    SELECT c.tbl, c.id, c.completed, c.source, c.broker_id,
      coalesce(d.latest_day >= (c.contacted_at AT TIME ZONE 'Asia/Almaty')::date, false) AS converted,
      d.client_id IS NULL AS without_linked_deal
    FROM clients c LEFT JOIN linked_deals d ON d.client_table = c.tbl AND d.client_id = c.id
    WHERE c.contacted_at BETWEEN a AND b
  ), split_rows AS (
    SELECT d.tbl, d.id, d.direction, d.broker_id, d.broker, d.commission,
      NULLIF(btrim(p.participant ->> 'name'), '') AS participant_name,
      p.participant ->> 'kind' = 'external' AS external,
      p.participant ->> 'profile_id' AS participant_id,
      CASE WHEN p.participant ->> 'amount' ~ '^-?\d+(\.\d+)?$' THEN (p.participant ->> 'amount')::numeric ELSE 0 END AS share
    FROM closed d LEFT JOIN LATERAL (
      SELECT participant
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.commission_split -> 'participants') = 'array'
        THEN d.commission_split -> 'participants' ELSE '[]'::jsonb END) participant
      WHERE NULLIF(btrim(participant ->> 'name'), '') IS NOT NULL
    ) p ON true
  ), resolved_credits AS (
    SELECT s.*, COALESCE(s.participant_name, NULLIF(btrim(s.broker), '')) AS saved_name,
      CASE WHEN s.external THEN NULL
           WHEN s.participant_id IS NOT NULL THEN identified.id
           WHEN s.participant_name IS NULL OR lower(regexp_replace(s.participant_name, '\s+', ' ', 'g'))
              = lower(regexp_replace(btrim(s.broker), '\s+', ' ', 'g'))
             THEN COALESCE(assigned.id, matches.id)
           ELSE matches.id END AS profile_id
    FROM split_rows s
    LEFT JOIN profile_labels assigned ON assigned.id = s.broker_id
    LEFT JOIN profile_labels identified ON identified.id::text = s.participant_id
    LEFT JOIN profile_names matches ON matches.name_key =
      lower(regexp_replace(COALESCE(s.participant_name, btrim(s.broker)), '\s+', ' ', 'g'))
  ), deal_credits AS (
    SELECT r.tbl, r.id, r.direction,
      CASE WHEN r.profile_id IS NOT NULL THEN 'profile:' || r.profile_id
           WHEN r.saved_name IS NULL THEN 'unassigned'
           ELSE (CASE WHEN r.external THEN 'external:' ELSE 'legacy:' END)
             || lower(regexp_replace(r.saved_name, '\s+', ' ', 'g')) END AS person_key,
      COALESCE(p.label, CASE WHEN r.external THEN r.saved_name || ' (внешний)' ELSE r.saved_name END, 'Без брокера') AS label,
      CASE WHEN r.participant_name IS NULL THEN COALESCE(r.commission, 0) ELSE r.share END AS commission
    FROM resolved_credits r LEFT JOIN profile_labels p ON p.id = r.profile_id
  ), broker_categories AS (
    SELECT person_key, min(label) AS label,
      COALESCE(direction, '—') AS category,
      count(DISTINCT (tbl,id)) AS count, sum(commission) AS revenue
    FROM deal_credits GROUP BY person_key, 3
  ), object_events AS (
    SELECT e.kind, e.broker_id, e.rejection_reason FROM public.crm_client_object_events e
    WHERE e.occurred_at BETWEEN a AND b AND (p_category IS NULL
      OR e.client_table = CASE p_category WHEN 'arenda' THEN 'clients_arenda' ELSE 'clients_prodaja' END)
  ), task_dates AS (
    SELECT t.id, t.status, t.created_at, t.completed_at,
      t.entity_table, t.entity_id, t.client_table, t.client_id,
      CASE WHEN t.status <> 'Завершено' THEN public.crm_metric_time(t.due_date) +
      CASE WHEN btrim(t.due_date) ~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4})$'
        THEN interval '23 hours 59 minutes 59 seconds' ELSE interval '0' END END AS due_at
    FROM public.tasks t
    LEFT JOIN deals d ON p_category IS NOT NULL AND d.tbl = t.entity_table
      AND d.id::text = t.entity_id AND d.direction = p_category
    -- Active tasks contribute to the current workload irrespective of the window.
    -- Finished tasks are only used for done / hours within the window.
    WHERE (t.status NOT IN ('Завершено','Отменена')
        OR (t.status = 'Завершено' AND t.completed_at BETWEEN a AND b))
      AND (p_category IS NULL OR d.id IS NOT NULL
        OR t.client_table = CASE p_category WHEN 'arenda' THEN 'clients_arenda' ELSE 'clients_prodaja' END
        OR t.entity_table = CASE p_category WHEN 'arenda' THEN 'clients_arenda' ELSE 'clients_prodaja' END
        OR (t.entity_table = 'properties' AND EXISTS (
          SELECT 1 FROM public.properties p
          WHERE p.id = CASE WHEN t.entity_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
            THEN t.entity_id::uuid END
            AND p.deal_type IN (p_category, 'both')))
        OR (t.entity_table = 'objects' AND EXISTS (
          -- Cast the task reference, not the indexed catalogue key. Keep exact
          -- canonical text matching and ignore malformed or oversized references.
          SELECT 1 FROM public.objects o
          WHERE o.krisha_id = CASE WHEN t.entity_id ~ '^(0|-?[1-9][0-9]{0,18})$' THEN
            CASE WHEN t.entity_id::numeric BETWEEN -9223372036854775808 AND 9223372036854775807
              THEN t.entity_id::bigint END END
            AND o.deal_type = CASE p_category WHEN 'arenda' THEN 'Аренда' ELSE 'Продажа' END)))
  ), working_krisha_ids AS (
    SELECT o.krisha_id FROM public.objects o JOIN public.owners own ON own.id = o.crm_owner_id
      WHERE o.crm_owner_table = 'owners' AND o.crm_owner_id IS NOT NULL AND own.status <> 'archived'
    UNION
    SELECT l.krisha_id FROM public.client_objects l
      JOIN clients c ON c.tbl = l.client_table AND c.id = l.client_id AND c.archived_at IS NULL AND c.in_progress
      WHERE l.krisha_id IS NOT NULL AND l.removed_at IS NULL AND l.status <> 'rejected'
    UNION
    SELECT CASE WHEN t.entity_id ~ '^[0-9]{1,16}$' AND t.entity_table = 'objects' THEN t.entity_id::bigint
      WHEN t.client_table = 'objects' THEN t.client_id END
    FROM task_dates t WHERE t.status NOT IN ('Завершено','Отменена') AND
      (t.entity_table = 'objects' OR t.client_table = 'objects')
  ), krisha_in_work AS (
    SELECT DISTINCT ON (o.krisha_id) o.krisha_id, o.prop_type, o.district
    FROM public.objects o JOIN working_krisha_ids w ON w.krisha_id = o.krisha_id
    WHERE o.is_active AND o.crm_deal_status = 'available' AND o.krisha_id > 0
      AND (p_category IS NULL OR o.deal_type = CASE p_category WHEN 'arenda' THEN 'Аренда' ELSE 'Продажа' END)
    ORDER BY o.krisha_id, o.id
  ), properties AS (
    SELECT COALESCE(NULLIF(property_type,''),'Не указан') AS kind, COALESCE(NULLIF(district,''),'Не указан') AS district, 'Наши объекты' AS source
    FROM public.properties WHERE status = 'Активно' AND (p_category IS NULL OR deal_type IN (p_category, 'both'))
    UNION ALL
    SELECT COALESCE(NULLIF(prop_type,''),'Не указан'), COALESCE(NULLIF(district,''),'Не указан'), 'Krisha.kz · В работе'
    FROM krisha_in_work
  ), rental_states AS (
    SELECT CASE WHEN rental_released_at IS NOT NULL OR rental_end_date < local_today THEN 'ended'
      WHEN rental_start_date IS NULL OR rental_end_date IS NULL THEN 'undated'
      WHEN rental_start_date > local_today THEN 'scheduled' ELSE 'active' END AS status
    FROM recorded WHERE direction = 'arenda'
  ), staff_events AS (
    SELECT 'profile:' || p.id AS person_key, p.label, count(*) AS clients, 0::bigint AS viewings,
      0::bigint AS deals, 0::numeric AS commission, 0::bigint AS overdue
      FROM new_clients c JOIN profile_labels p ON p.id = c.broker_id GROUP BY p.id, p.label
    UNION ALL
    SELECT 'profile:' || p.id, p.label, 0, count(*), 0, 0, 0
      FROM object_events e JOIN profile_labels p ON p.id = e.broker_id
      WHERE e.kind = 'viewed' GROUP BY p.id, p.label
    UNION ALL
    SELECT person_key, min(label), 0, 0, count(DISTINCT (tbl,id)), sum(commission), 0
      FROM deal_credits GROUP BY person_key
    UNION ALL
    SELECT 'profile:' || p.id, p.label, 0, 0, 0, 0, count(*)
      FROM task_dates t JOIN public.task_assignees assignee ON assignee.task_id = t.id
      JOIN profile_labels p ON p.id = assignee.assignee_id
      WHERE t.status NOT IN ('Завершено','Отменена') AND t.due_at < now() GROUP BY p.id, p.label
  )
  SELECT jsonb_build_object(
    'reportVersion', 2,
    'summary', jsonb_build_object(
      'kpi',(SELECT jsonb_build_object(
        'revenue',coalesce(sum(commission),0),
        'average',coalesce(avg(coalesce(commission,0)),0),
        'median',coalesce(percentile_cont(0.5) WITHIN GROUP (ORDER BY coalesce(commission,0)::double precision),0),
        'closedCount',count(*),
        'totalCount',(SELECT count(*) FROM deals WHERE closed_at BETWEEN a AND b
          AND (p_category IS NULL OR direction = p_category))
      ) FROM closed),
      'monthly',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.key),'[]') FROM (
        SELECT month_key AS key, count(*) AS count, coalesce(sum(commission),0) AS revenue FROM closed GROUP BY 1
      ) x),
      'byType',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.revenue DESC,x.type),'[]') FROM (
        SELECT type_label AS type, count(*) AS count, coalesce(sum(commission),0) AS revenue FROM closed GROUP BY 1
      ) x),
      'byCategory',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.category),'[]') FROM (
        SELECT coalesce(direction,'—') AS category, count(*) AS count, coalesce(sum(commission),0) AS revenue FROM closed GROUP BY 1
      ) x)
    ),
    'clients', (SELECT jsonb_build_object('new',count(*),
      'active',(SELECT count(*) FROM clients WHERE archived_at IS NULL AND in_progress),
      'unclassified',(SELECT count(*) FROM client_rows c WHERE c.archived_at IS NULL
        AND COALESCE(c.type,'') NOT IN ('Квартира','Квартиры','Дом','Дома','Земля','Помещение','Помещения')),
      'converted',count(*) FILTER (WHERE converted),
      'withoutLinkedDeal',count(*) FILTER (WHERE completed = 'Сделка завершена' AND without_linked_deal)) FROM new_clients),
    'sources', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC, x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(btrim(source),''),'Не указан') label,count(*) FROM new_clients GROUP BY 1
    ) x),
    'funnel', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC, x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(completed,''),'Без статуса') label,count(*) FROM clients WHERE archived_at IS NULL GROUP BY 1
    ) x),
    'properties', (SELECT count(*) FROM properties),
    'propertySources', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT source.label, COALESCE(totals.count,0) AS count
      FROM (VALUES ('Наши объекты'), ('Krisha.kz · В работе')) source(label)
      LEFT JOIN (SELECT source, count(*) FROM properties GROUP BY source) totals ON totals.source = source.label
    ) x),
    'propertyTypes', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT kind label,count(*) FROM properties GROUP BY 1
    ) x),
    'districts', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT district label,count(*) FROM properties GROUP BY 1 ORDER BY count(*) DESC, 1
    ) x),
    'rentals', (SELECT jsonb_build_object('active',count(*) FILTER (WHERE status = 'active'),
      'scheduled',count(*) FILTER (WHERE status = 'scheduled'),
      'ended',count(*) FILTER (WHERE status = 'ended'),
      'undated',count(*) FILTER (WHERE status = 'undated')) FROM rental_states),
    'priceChanges', (SELECT jsonb_build_object('raised', count(*) FILTER (WHERE new_price > old_price),
      'lowered', count(*) FILTER (WHERE new_price < old_price)) FROM public.crm_object_price_events
      WHERE created_at BETWEEN a AND b AND (p_category IS NULL OR direction = p_category)),
    'tasks', (SELECT jsonb_build_object('done',count(*) FILTER (WHERE status = 'Завершено' AND completed_at BETWEEN a AND b),
      'overdue',count(*) FILTER (WHERE status NOT IN ('Завершено','Отменена') AND due_at < now()),
      'hours',avg(EXTRACT(epoch FROM (completed_at - created_at)) / 3600) FILTER (WHERE status = 'Завершено' AND completed_at BETWEEN a AND b AND completed_at >= created_at)) FROM task_dates),
    'workload', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(btrim(concat_ws(' ', p.first_name, p.last_name)),''),NULLIF(p.full_name,''),p.username,'Без имени') label,
        count(*), count(*) FILTER (WHERE t.due_at < now()) overdue
      FROM task_dates t JOIN public.task_assignees assignee ON assignee.task_id = t.id
      JOIN public.profiles p ON p.id = assignee.assignee_id WHERE t.status NOT IN ('Завершено','Отменена')
      GROUP BY p.id ORDER BY count(*) DESC, p.id
    ) x),
    'staff', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.deals DESC,x.clients DESC,x.label),'[]') FROM (
      SELECT e.person_key AS id, min(e.label) label,
        sum(e.clients) clients, sum(e.viewings) viewings, sum(e.deals) deals, sum(e.commission) commission, sum(e.overdue) overdue
      FROM staff_events e GROUP BY e.person_key
    ) x),
    'brokerBreakdown', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.revenue DESC,x.broker),'[]') FROM (
      SELECT person_key AS "brokerKey", min(label) AS broker, sum(revenue) AS revenue, sum(count) AS count,
        jsonb_agg(jsonb_build_object('category',category,'revenue',revenue,'count',count) ORDER BY category) AS rows
      FROM broker_categories GROUP BY person_key
    ) x),
    'picked', (SELECT count(*) FROM public.client_objects l
      WHERE l.created_at BETWEEN a AND b AND l.removed_at IS NULL
        AND (p_category IS NULL OR l.client_table = CASE p_category WHEN 'arenda' THEN 'clients_arenda' ELSE 'clients_prodaja' END)),
    'viewings', (SELECT jsonb_build_object('sent',count(*) FILTER (WHERE kind = 'sent'),
      'viewed',count(*) FILTER (WHERE kind = 'viewed'),
      'rejected',count(*) FILTER (WHERE kind = 'rejected')) FROM object_events),
    'undatedRejections', (SELECT count(*) FROM public.client_objects l JOIN clients c
      ON c.tbl = l.client_table AND c.id = l.client_id WHERE l.status = 'rejected' AND l.removed_at IS NULL AND c.archived_at IS NULL AND NOT EXISTS (
        SELECT 1 FROM public.crm_client_object_events e WHERE e.client_object_id = l.id AND e.kind = 'rejected'
      )),
    'reasons', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(btrim(rejection_reason),''),'Не указана') label,count(*) FROM object_events
        WHERE kind = 'rejected' GROUP BY 1 ORDER BY count(*) DESC, 1
    ) x),
    'finance', (SELECT jsonb_build_object('turnover',COALESCE(sum(amount),0),'commission',COALESCE(sum(commission),0),
      'deals', count(*), 'withExpenses',count(expenses),'expenses', sum(expenses),
      'profit',sum(COALESCE(commission,0) - expenses)) FROM closed)
  ) INTO result;
  RETURN result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.crm_insights(timestamptz,timestamptz,text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_insights(timestamptz,timestamptz,text) TO authenticated;
CREATE OR REPLACE FUNCTION public.crm_employee_insights(
  p_from timestamptz, p_to timestamptz, p_category text, p_employee bigint
)
RETURNS jsonb LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public, pg_temp
SET jit = off
AS $$
DECLARE
  a timestamptz := COALESCE(p_from, '-infinity'::timestamptz);
  b timestamptz := COALESCE(p_to, 'infinity'::timestamptz);
  local_today date := (now() AT TIME ZONE 'Asia/Almaty')::date;
  result jsonb;
BEGIN
  IF public.crm_user_role(auth.uid()) IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Нет доступа' USING ERRCODE = '42501';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_employee AND is_active) THEN
    RAISE EXCEPTION 'Сотрудник недоступен' USING ERRCODE = 'PT404';
  END IF;
  WITH profile_labels AS (
    SELECT id, full_name, btrim(concat_ws(' ', first_name, last_name)) AS display_name,
      COALESCE(NULLIF(btrim(concat_ws(' ', first_name, last_name)),''),NULLIF(btrim(full_name),''),username,'Без имени') AS label
    FROM public.profiles
  ), profile_names AS (
    SELECT lower(regexp_replace(btrim(alias), '\s+', ' ', 'g')) AS name_key, min(id) AS id
    FROM profile_labels p CROSS JOIN LATERAL unnest(ARRAY[p.display_name, p.full_name]) alias
    WHERE NULLIF(btrim(alias),'') IS NOT NULL GROUP BY 1 HAVING count(DISTINCT id) = 1
  ), client_base AS (
    SELECT 'clients_arenda' AS tbl, id, type, date, created_at, completed, source, broker_id, broker, archived_at FROM public.clients_arenda
      WHERE archived_at IS NULL AND (p_category IS NULL OR p_category = 'arenda')
    UNION ALL
    SELECT 'clients_prodaja', id, type, date, created_at, completed, source, broker_id, broker, archived_at FROM public.clients_prodaja
      WHERE archived_at IS NULL AND (p_category IS NULL OR p_category = 'pokupka')
  ), client_rows AS (
    -- Missing IDs are resolved in this report only. A shared alias never
    -- identifies an employee, including when a namesake has been deactivated.
    SELECT c.tbl,c.id,c.type,c.date,c.created_at,c.completed,c.source,c.archived_at,
      coalesce(c.broker_id,m.id) AS broker_id
    FROM client_base c LEFT JOIN profile_names m ON c.broker_id IS NULL
      AND m.name_key = lower(regexp_replace(btrim(c.broker), '\s+', ' ', 'g'))
    WHERE coalesce(c.broker_id,m.id) = p_employee
  ), clients AS (
    SELECT c.*, COALESCE(public.crm_metric_time(date), created_at) AS contacted_at,
      COALESCE(completed,'') NOT IN ('Сделка завершена','Закрыт без сделки','Приостановлен','Заморожен','Заморожено') AS in_progress
    FROM client_rows c
    WHERE type IN ('Квартира','Квартиры','Дом','Дома','Земля','Помещение','Помещения')
  ), deal_rows AS (
    SELECT 'deals_kvartiry' AS tbl, id, category, completed, type, amount, commission, expenses, broker_id, broker, commission_split,
      client_table, client_id, rental_start_date, rental_end_date, rental_released_at, completion_date, created_at
    FROM public.deals_kvartiry
    UNION ALL SELECT 'deals_pomescheniya', id, category, completed, type, amount, commission, expenses, broker_id, broker, commission_split,
      client_table, client_id, rental_start_date, rental_end_date, rental_released_at, completion_date, created_at
    FROM public.deals_pomescheniya
    UNION ALL SELECT 'deals_zemlya', id, category, completed, type, amount, commission, expenses, broker_id, broker, commission_split,
      client_table, client_id, rental_start_date, rental_end_date, rental_released_at, completion_date, created_at
    FROM public.deals_zemlya
  ), deals AS (
    SELECT d.*, COALESCE(public.crm_metric_time(completion_date),created_at) AS closed_at,
      COALESCE(public.crm_catalog_direction(btrim(category)),
        CASE btrim(category) WHEN 'Аренда' THEN 'arenda' WHEN 'Продажа' THEN 'pokupka' END,
        CASE client_table WHEN 'clients_arenda' THEN 'arenda' WHEN 'clients_prodaja' THEN 'pokupka' END) AS direction
    FROM deal_rows d
  ), recorded AS (
    SELECT * FROM deals WHERE completed IN ('Сделка','Завершено')
      AND (p_category IS NULL OR direction = p_category)
  ), linked_deals AS (
    -- One record per contact. A linked deal outside the report window still counts
    -- for withoutLinkedDeal, while conversion requires a closing day in the window.
    SELECT client_table, client_id,
      max((closed_at AT TIME ZONE 'Asia/Almaty')::date)
        FILTER (WHERE closed_at BETWEEN a AND b) AS latest_day
    FROM recorded WHERE client_table IS NOT NULL AND client_id IS NOT NULL AND closed_at IS NOT NULL
    GROUP BY client_table, client_id
  ), new_clients AS (
    SELECT c.tbl, c.id, c.completed, c.source, c.broker_id,
      coalesce(d.latest_day >= (c.contacted_at AT TIME ZONE 'Asia/Almaty')::date, false) AS converted,
      d.client_id IS NULL AS without_linked_deal
    FROM clients c LEFT JOIN linked_deals d ON d.client_table = c.tbl AND d.client_id = c.id
    WHERE c.contacted_at BETWEEN a AND b
  ), split_rows AS (
    SELECT d.tbl, d.id, d.direction, d.broker_id, d.broker, d.commission,
      NULLIF(btrim(p.participant ->> 'name'), '') AS participant_name,
      p.participant ->> 'kind' = 'external' AS external,
      p.participant ->> 'profile_id' AS participant_id,
      CASE WHEN p.participant ->> 'amount' ~ '^-?\d+(\.\d+)?$' THEN (p.participant ->> 'amount')::numeric ELSE 0 END AS share
    FROM recorded d LEFT JOIN LATERAL (
      SELECT participant
      FROM jsonb_array_elements(CASE WHEN jsonb_typeof(d.commission_split -> 'participants') = 'array'
        THEN d.commission_split -> 'participants' ELSE '[]'::jsonb END) participant
      WHERE NULLIF(btrim(participant ->> 'name'), '') IS NOT NULL
    ) p ON true
  ), resolved_credits AS (
    SELECT s.*, COALESCE(s.participant_name, NULLIF(btrim(s.broker), '')) AS saved_name,
      CASE WHEN s.external THEN NULL
           WHEN s.participant_id IS NOT NULL THEN identified.id
           WHEN s.participant_name IS NULL OR lower(regexp_replace(s.participant_name, '\s+', ' ', 'g'))
              = lower(regexp_replace(btrim(s.broker), '\s+', ' ', 'g'))
             THEN COALESCE(assigned.id, matches.id)
           ELSE matches.id END AS profile_id
    FROM split_rows s
    LEFT JOIN profile_labels assigned ON assigned.id = s.broker_id
    LEFT JOIN profile_labels identified ON identified.id::text = s.participant_id
    LEFT JOIN profile_names matches ON matches.name_key =
      lower(regexp_replace(COALESCE(s.participant_name, btrim(s.broker)), '\s+', ' ', 'g'))
  ), deal_credits AS (
    -- Each deal counts once per employee, even with multiple credited portions.
    SELECT tbl, id, sum(CASE WHEN participant_name IS NULL THEN coalesce(commission, 0) ELSE share END) AS credit
    FROM resolved_credits WHERE profile_id = p_employee GROUP BY tbl, id
  ), employee_deals AS (
    SELECT r.*, c.credit FROM recorded r JOIN deal_credits c USING (tbl,id)
  ), closed AS (
    SELECT d.*, to_char(d.closed_at AT TIME ZONE 'Asia/Almaty', 'YYYY-MM') AS month_key,
      CASE WHEN tbl = 'deals_kvartiry' THEN 'Квартиры'
           WHEN tbl = 'deals_pomescheniya' THEN 'Помещения'
           WHEN btrim(type) IN ('Дом','Дома') THEN 'Дома'
           WHEN btrim(type) IN ('Земля','Участок','Земельный участок') THEN 'Участки'
           ELSE 'Тип не указан' END AS type_label
    FROM employee_deals d WHERE closed_at BETWEEN a AND b
  ), object_events AS (
    SELECT e.kind, e.broker_id, e.rejection_reason FROM public.crm_client_object_events e
    WHERE e.broker_id = p_employee AND e.occurred_at BETWEEN a AND b AND (p_category IS NULL
      OR e.client_table = CASE p_category WHEN 'arenda' THEN 'clients_arenda' ELSE 'clients_prodaja' END)
  ), task_dates AS (
    SELECT t.id, t.status, t.created_at, t.completed_at,
      t.entity_table, t.entity_id, t.client_table, t.client_id,
      CASE WHEN t.status <> 'Завершено' THEN public.crm_metric_time(t.due_date) +
      CASE WHEN btrim(t.due_date) ~ '^(\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4})$'
        THEN interval '23 hours 59 minutes 59 seconds' ELSE interval '0' END END AS due_at
    FROM public.tasks t
    LEFT JOIN deals d ON p_category IS NOT NULL AND d.tbl = t.entity_table
      AND d.id::text = t.entity_id AND d.direction = p_category
    -- Active tasks contribute to the current workload irrespective of the window.
    -- Finished tasks are only used for done / hours within the window.
    WHERE EXISTS (SELECT 1 FROM public.task_assignees ta WHERE ta.task_id = t.id AND ta.assignee_id = p_employee)
      AND (t.status NOT IN ('Завершено','Отменена')
        OR (t.status = 'Завершено' AND t.completed_at BETWEEN a AND b))
      AND (p_category IS NULL OR d.id IS NOT NULL
        OR t.client_table = CASE p_category WHEN 'arenda' THEN 'clients_arenda' ELSE 'clients_prodaja' END
        OR t.entity_table = CASE p_category WHEN 'arenda' THEN 'clients_arenda' ELSE 'clients_prodaja' END
        OR (t.entity_table = 'properties' AND EXISTS (
          SELECT 1 FROM public.properties p
          WHERE p.id = CASE WHEN t.entity_id ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
            THEN t.entity_id::uuid END
            AND p.deal_type IN (p_category, 'both')))
        OR (t.entity_table = 'objects' AND EXISTS (
          -- Cast the task reference, not the indexed catalogue key. Keep exact
          -- canonical text matching and ignore malformed or oversized references.
          SELECT 1 FROM public.objects o
          WHERE o.krisha_id = CASE WHEN t.entity_id ~ '^(0|-?[1-9][0-9]{0,18})$' THEN
            CASE WHEN t.entity_id::numeric BETWEEN -9223372036854775808 AND 9223372036854775807
              THEN t.entity_id::bigint END END
            AND o.deal_type = CASE p_category WHEN 'arenda' THEN 'Аренда' ELSE 'Продажа' END)))
  ), working_krisha_ids AS (
    SELECT o.krisha_id FROM public.objects o JOIN public.owners own ON own.id = o.crm_owner_id
      WHERE o.crm_owner_table = 'owners' AND o.crm_owner_id IS NOT NULL AND own.status <> 'archived' AND own.broker_id = p_employee
    UNION
    SELECT l.krisha_id FROM public.client_objects l
      JOIN clients c ON c.tbl = l.client_table AND c.id = l.client_id AND c.archived_at IS NULL AND c.in_progress
      WHERE l.krisha_id IS NOT NULL AND l.removed_at IS NULL AND l.status <> 'rejected'
    UNION
    SELECT CASE WHEN t.entity_id ~ '^[0-9]{1,16}$' AND t.entity_table = 'objects' THEN t.entity_id::bigint
      WHEN t.client_table = 'objects' THEN t.client_id END
    FROM task_dates t WHERE t.status NOT IN ('Завершено','Отменена') AND
      (t.entity_table = 'objects' OR t.client_table = 'objects')
  ), krisha_in_work AS (
    SELECT DISTINCT ON (o.krisha_id) o.krisha_id, o.prop_type, o.district
    FROM public.objects o JOIN working_krisha_ids w ON w.krisha_id = o.krisha_id
    WHERE o.is_active AND o.crm_deal_status = 'available' AND o.krisha_id > 0
      AND (p_category IS NULL OR o.deal_type = CASE p_category WHEN 'arenda' THEN 'Аренда' ELSE 'Продажа' END)
    ORDER BY o.krisha_id, o.id
  ), properties AS (
    SELECT COALESCE(NULLIF(property_type,''),'Не указан') AS kind, COALESCE(NULLIF(district,''),'Не указан') AS district, 'Наши объекты' AS source
    FROM public.properties WHERE broker_id = p_employee AND status = 'Активно' AND (p_category IS NULL OR deal_type IN (p_category, 'both'))
    UNION ALL
    SELECT COALESCE(NULLIF(prop_type,''),'Не указан'), COALESCE(NULLIF(district,''),'Не указан'), 'Krisha.kz · В работе'
    FROM krisha_in_work
  ), rental_states AS (
    SELECT CASE WHEN rental_released_at IS NOT NULL OR rental_end_date < local_today THEN 'ended'
      WHEN rental_start_date IS NULL OR rental_end_date IS NULL THEN 'undated'
      WHEN rental_start_date > local_today THEN 'scheduled' ELSE 'active' END AS status
    FROM employee_deals WHERE direction = 'arenda'

  )
  SELECT jsonb_build_object(
    'employeeId',p_employee,
    -- Full amounts for deals involving this employee. Personal KPIs use credit.
    'finance',(SELECT jsonb_build_object(
      'turnover',coalesce(sum(amount),0), 'commission',coalesce(sum(commission),0),
      'deals',count(*), 'withExpenses',count(expenses), 'expenses',sum(expenses),
      'profit',sum(coalesce(commission,0) - expenses)
    ) FROM closed),
    'kpi',(SELECT jsonb_build_object(
      'revenue',coalesce(sum(credit),0),
      'average',coalesce(avg(credit),0),
      'median',coalesce(percentile_cont(0.5) WITHIN GROUP (ORDER BY credit::double precision),0),
      'closedCount',count(*),
      'totalCount',count(*)
    ) FROM closed),
    'monthly',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.key),'[]') FROM (
      SELECT month_key AS key, count(*) AS count, sum(credit) AS revenue FROM closed GROUP BY 1
    ) x),
    'byType',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.revenue DESC,x.type),'[]') FROM (
      SELECT type_label AS type, count(*) AS count, sum(credit) AS revenue FROM closed GROUP BY 1
    ) x),
    'byCategory',(SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.category),'[]') FROM (
      SELECT coalesce(direction,'—') AS category, count(*) AS count, sum(credit) AS revenue FROM closed GROUP BY 1
    ) x),
    'insights', jsonb_build_object(
    'clients', (SELECT jsonb_build_object('new',count(*),
      'active',(SELECT count(*) FROM clients WHERE archived_at IS NULL AND in_progress),
      'unclassified',(SELECT count(*) FROM client_rows c WHERE c.archived_at IS NULL
        AND COALESCE(c.type,'') NOT IN ('Квартира','Квартиры','Дом','Дома','Земля','Помещение','Помещения')),
      'converted',count(*) FILTER (WHERE converted),
      'withoutLinkedDeal',count(*) FILTER (WHERE completed = 'Сделка завершена' AND without_linked_deal)) FROM new_clients),
    'sources', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC, x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(btrim(source),''),'Не указан') label,count(*) FROM new_clients GROUP BY 1
    ) x),
    'funnel', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC, x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(completed,''),'Без статуса') label,count(*) FROM clients WHERE archived_at IS NULL GROUP BY 1
    ) x),
    'properties', (SELECT count(*) FROM properties),
    'propertySources', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT source.label, COALESCE(totals.count,0) AS count
      FROM (VALUES ('Наши объекты'), ('Krisha.kz · В работе')) source(label)
      LEFT JOIN (SELECT source, count(*) FROM properties GROUP BY source) totals ON totals.source = source.label
    ) x),
    'propertyTypes', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT kind label,count(*) FROM properties GROUP BY 1
    ) x),
    'districts', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT district label,count(*) FROM properties GROUP BY 1 ORDER BY count(*) DESC, 1
    ) x),
    'rentals', (SELECT jsonb_build_object('active',count(*) FILTER (WHERE status = 'active'),
      'scheduled',count(*) FILTER (WHERE status = 'scheduled'),
      'ended',count(*) FILTER (WHERE status = 'ended'),
      'undated',count(*) FILTER (WHERE status = 'undated')) FROM rental_states),
    'priceChanges', (SELECT jsonb_build_object('raised', count(*) FILTER (WHERE new_price > old_price),
      'lowered', count(*) FILTER (WHERE new_price < old_price)) FROM public.crm_object_price_events ev
      WHERE ev.created_at BETWEEN a AND b AND (p_category IS NULL OR ev.direction = p_category)
        AND ((ev.entity_table = 'properties' AND EXISTS (
          SELECT 1 FROM public.properties pr WHERE pr.id::text = ev.entity_id AND pr.broker_id = p_employee))
          OR (ev.entity_table = 'objects' AND EXISTS (
            SELECT 1 FROM public.objects kr JOIN working_krisha_ids w ON w.krisha_id = kr.krisha_id
            WHERE kr.id::text = ev.entity_id)))),
    'tasks', (SELECT jsonb_build_object('done',count(*) FILTER (WHERE status = 'Завершено' AND completed_at BETWEEN a AND b),
      'overdue',count(*) FILTER (WHERE status NOT IN ('Завершено','Отменена') AND due_at < now()),
      'hours',avg(EXTRACT(epoch FROM (completed_at - created_at)) / 3600) FILTER (WHERE status = 'Завершено' AND completed_at BETWEEN a AND b AND completed_at >= created_at)) FROM task_dates),
    'workload', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(btrim(concat_ws(' ', p.first_name, p.last_name)),''),NULLIF(p.full_name,''),p.username,'Без имени') label,
        count(*), count(*) FILTER (WHERE t.due_at < now()) overdue
      FROM task_dates t JOIN public.task_assignees assignee ON assignee.task_id = t.id
      JOIN public.profiles p ON p.id = assignee.assignee_id WHERE assignee.assignee_id = p_employee AND t.status NOT IN ('Завершено','Отменена')
      GROUP BY p.id ORDER BY count(*) DESC, p.id
    ) x),
    'staff','[]'::jsonb,
    'picked', (SELECT count(*) FROM public.client_objects l
      WHERE l.created_at BETWEEN a AND b AND l.removed_at IS NULL
        AND (p_category IS NULL OR l.client_table = CASE p_category WHEN 'arenda' THEN 'clients_arenda' ELSE 'clients_prodaja' END) AND l.broker_id = p_employee),
    'viewings', (SELECT jsonb_build_object('sent',count(*) FILTER (WHERE kind = 'sent'),
      'viewed',count(*) FILTER (WHERE kind = 'viewed'),
      'rejected',count(*) FILTER (WHERE kind = 'rejected')) FROM object_events),
    'undatedRejections', (SELECT count(*) FROM public.client_objects l JOIN clients c
      ON c.tbl = l.client_table AND c.id = l.client_id WHERE l.status = 'rejected' AND l.removed_at IS NULL AND c.archived_at IS NULL AND NOT EXISTS (
        SELECT 1 FROM public.crm_client_object_events e WHERE e.client_object_id = l.id AND e.kind = 'rejected'
      )),
    'reasons', (SELECT COALESCE(jsonb_agg(to_jsonb(x) ORDER BY x.count DESC,x.label),'[]') FROM (
      SELECT COALESCE(NULLIF(btrim(rejection_reason),''),'Не указана') label,count(*) FROM object_events
        WHERE kind = 'rejected' GROUP BY 1 ORDER BY count(*) DESC, 1
    ) x)
    )
  ) INTO result;
  RETURN result;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.crm_employee_insights(timestamptz,timestamptz,text,bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.crm_employee_insights(timestamptz,timestamptz,text,bigint) TO authenticated;
NOTIFY pgrst, 'reload schema';
COMMIT;
