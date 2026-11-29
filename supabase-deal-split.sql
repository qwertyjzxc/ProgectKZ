-- Совместная сделка: разбивка комиссии между участниками и доля компании
-- Выполнить в Supabase Dashboard → SQL Editor → Run

ALTER TABLE deals_kvartiry ADD COLUMN IF NOT EXISTS commission_split JSONB;
ALTER TABLE deals_pomescheniya ADD COLUMN IF NOT EXISTS commission_split JSONB;
ALTER TABLE deals_zemlya ADD COLUMN IF NOT EXISTS commission_split JSONB;

-- Обновить кэш схемы API, чтобы новая колонка стала видна сразу
NOTIFY pgrst, 'reload schema';
