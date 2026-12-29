import type { SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, unknown>;
type SavedClient = Row & { id: number; name: string; type: string; broker?: string; completed?: string; resume_date?: string; reason?: string };

function reportSchemaDrift(table: string, message?: string) {
  const match = message?.match(/Could not find the '([^']+)' column/);
  if (match) console.warn(`[schema-drift] таблица "${table}": отсутствует колонка "${match[1]}". Запись отменена.`);
}

export async function insertWithColumnFallback(db: SupabaseClient, table: string, row: Row) {
  const result = await db.from(table).insert(row).select("*").single<SavedClient>();
  reportSchemaDrift(table, result.error?.message);
  return result;
}

export async function updateWithColumnFallback(db: SupabaseClient, table: string, row: Row, id: string | number, version: number) {
  const result = await db.from(table).update(row).eq("id", id).eq("crm_version", version).select("*").maybeSingle<SavedClient>();
  reportSchemaDrift(table, result.error?.message);
  return result;
}

export async function upsertWithColumnFallback(db: SupabaseClient, table: string, rows: Row[], onConflict: string) {
  const { error } = await db.from(table).upsert(rows, { onConflict });
  reportSchemaDrift(table, error?.message);
  return { error };
}
