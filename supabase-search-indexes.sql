-- Выполнить в SQL Editor Supabase. Безопасно перезапускать (идемпотентно).
-- Глобальный поиск (/api/search) ищет подстроку через ilike '%текст%' — обычный
-- btree-индекс его не ускоряет, поиск идёт полным проходом по таблице.
-- Триграммные GIN-индексы делают такой поиск быстрым даже на десятках тысяч строк.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

DO $$
DECLARE
  spec TEXT[][] := ARRAY[
    ['clients_arenda','name'], ['clients_arenda','phone'], ['clients_arenda','address'], ['clients_arenda','jk'], ['clients_arenda','contract'],
    ['clients_prodaja','name'], ['clients_prodaja','phone'], ['clients_prodaja','address'], ['clients_prodaja','jk'], ['clients_prodaja','contract'],
    ['owners_kvartiry','name'], ['owners_kvartiry','phone'], ['owners_kvartiry','address'], ['owners_kvartiry','jk'],
    ['owners_pomescheniya','name'], ['owners_pomescheniya','phone'], ['owners_pomescheniya','address'],
    ['owners_doma','name'], ['owners_doma','phone'], ['owners_doma','address'],
    ['owners_zemlya','name'], ['owners_zemlya','phone'], ['owners_zemlya','address'],
    ['deals_kvartiry','name'], ['deals_kvartiry','client'], ['deals_kvartiry','contract'], ['deals_kvartiry','number'],
    ['deals_pomescheniya','name'], ['deals_pomescheniya','client'], ['deals_pomescheniya','contract'], ['deals_pomescheniya','number'],
    ['deals_zemlya','name'], ['deals_zemlya','client'], ['deals_zemlya','contract'], ['deals_zemlya','number'],
    ['properties','title'], ['properties','address'], ['properties','complex_name'], ['properties','contract_number'],
    ['objects','title'], ['objects','address'],
    ['tasks','title'], ['tasks','client']
  ];
  i INT;
BEGIN
  FOR i IN 1..array_length(spec, 1) LOOP
    -- пропускаем несуществующие таблицы/колонки, чтобы миграция не падала на дрейфе схемы
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = spec[i][1] AND column_name = spec[i][2]
    ) THEN
      EXECUTE format(
        'CREATE INDEX IF NOT EXISTS %I ON public.%I USING gin (%I gin_trgm_ops)',
        'idx_trgm_' || spec[i][1] || '_' || spec[i][2], spec[i][1], spec[i][2]
      );
    END IF;
  END LOOP;
END $$;

-- Точный поиск по ID объявления Krisha
CREATE INDEX IF NOT EXISTS idx_objects_krisha_id ON public.objects (krisha_id);
