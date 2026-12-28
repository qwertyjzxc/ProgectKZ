-- Shared by the active and archived client lists. Leave original values intact.
CREATE OR REPLACE FUNCTION public.crm_client_funnel_status(value text)
RETURNS text LANGUAGE sql IMMUTABLE SET search_path = public AS $$
  SELECT CASE value
    WHEN 'Варианты отправлены' THEN 'Подбор объектов'
    WHEN 'Просмотр' THEN 'Подбор объектов'
    WHEN 'В процессе' THEN 'Сделка в процессе'
    WHEN 'Подготовка к сделке' THEN 'Сделка в процессе'
    WHEN 'Заморожен' THEN 'Приостановлен'
    WHEN 'Заморожено' THEN 'Приостановлен'
    ELSE value END
$$;
