import type { SupabaseClient } from "@supabase/supabase-js";
import { GRANT_TABLES } from "@/lib/crm-access";
import type { RecordOption } from "@/lib/crm-record-picker";
import { catalogDirection } from "@/lib/deal-object-catalog";

const CLIENT = { title: "name", info: ["address", "jk", "contract", "broker"], search: ["name", "address", "jk", "contract"] };
const DEAL = { title: "name", info: ["client", "address", "contract", "number"], search: ["name", "client", "address", "contract", "number"] };
const FIELDS = {
  clients_arenda: CLIENT, clients_prodaja: CLIENT,
  owners: { title: "name", info: ["object_details", "legacy_data", "broker"],
    search: ["name", "object_details->>address", "object_details->>jk", "legacy_data->>address", "legacy_data->>jk"] },
  properties: { title: "title", info: ["address", "complex_name", "property_type", "status"], search: ["title", "address", "complex_name"] },
  objects: { title: "title", info: ["address", "complex_name", "prop_type", "is_active"], search: ["title", "address", "complex_name"] },
  deals_kvartiry: DEAL, deals_pomescheniya: DEAL, deals_zemlya: DEAL,
  tasks: { title: "title", info: ["client", "status"], search: ["title", "client"] },
} satisfies Record<(typeof GRANT_TABLES)[number] | "objects", { title: string; info: string[]; search: string[] }>;

type PickerTable = keyof typeof FIELDS;
export type GrantTable = (typeof GRANT_TABLES)[number];
type Row = Record<string, unknown>;
const PAGE_SIZE = 8;

export function isGrantTable(table: unknown): table is GrantTable {
  return GRANT_TABLES.some(candidate => candidate === table);
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function recordOption(table: PickerTable, row: Row): RecordOption {
  const fields = FIELDS[table];
  const id = String(row[table === "objects" ? "krisha_id" : "id"]);
  const details = fields.info.map(field => stringValue(row[field])).filter(Boolean);
  if (table === "owners") {
    const manual = row.object_details as Row | null;
    const legacy = row.legacy_data as Row | null;
    details.unshift(stringValue(manual?.address ?? legacy?.address), stringValue(manual?.jk ?? legacy?.jk));
  }
  if (table === "objects" && row.is_active === false) details.push("В архиве CRM");
  return { table, id, title: stringValue(row[fields.title]) || (table === "objects" ? "Объявление Krisha №" + id : "Без названия"),
    detail: [...new Set(details.filter(Boolean))].join(" · ") };
}

function columns(table: PickerTable) {
  const fields = FIELDS[table];
  return [table === "objects" ? "krisha_id" : "id", fields.title, ...fields.info].join(",");
}

export async function listRecordOptions(db: SupabaseClient, table: PickerTable, params: URLSearchParams, unlinked = false, available = false) {
  const page = Math.max(1, Math.min(100_000, Number.parseInt(params.get("page") || "1", 10) || 1));
  const start = (page - 1) * PAGE_SIZE;
  const input = (params.get("q") || "").slice(0, 120).replace(/[%_*,()"\\]/g, " ");
  const term = Array.from(input, char => char.charCodeAt(0) < 32 ? " " : char).join("").trim();
  const direction = available ? catalogDirection(params.get("category")) : null;
  const countSmallCatalogue = table === "properties" && direction && !term && page === 1;
  let query = db.from(table).select(columns(table), countSmallCatalogue ? { count: "exact" } : undefined);
  if (unlinked) query = query.is("crm_owner_id", null);
  if (table === "objects") query = query.not("is_active", "is", null);
  if (available && table === "properties") query = query.eq("status", "Активно");
  if (available && table === "objects") query = query.eq("is_active", true).eq("crm_deal_status", "available");
  if (direction && (table === "properties" || table === "objects")) {
    const aliases = direction === "arenda" ? "arenda,Аренда" : "pokupka,prodaja,Продажа";
    query = query.or("deal_type.is.null,deal_type.eq.,deal_type.in.(" + aliases + ")");
  }
  if (term) query = query.or(FIELDS[table].search.map(field => field + '.ilike."%' + term + '%"').join(","));
  const { data, error, count } = await query.order("created_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false }).range(start, start + PAGE_SIZE);
  if (error) throw error;
  const records = data as unknown as Row[];
  return { items: records.slice(0, PAGE_SIZE).map(row => recordOption(table, row)), hasNext: records.length > PAGE_SIZE,
    ...(count === null || count === undefined ? {} : { total: count }) };
}

export async function describeGrantedRecords(db: SupabaseClient, grants: Array<{ entity_table: string; entity_id: string }>) {
  const descriptions = new Map<string, RecordOption>();
  await Promise.all(GRANT_TABLES.map(async table => {
    const ids = grants.filter(grant => grant.entity_table === table).map(grant => grant.entity_id);
    for (let i = 0; i < ids.length; i += 100) {
      const { data, error } = await db.from(table).select(columns(table)).in("id", ids.slice(i, i + 100));
      if (error) throw error;
      for (const row of data as unknown as Row[]) {
        const record = recordOption(table, row);
        descriptions.set(table + ":" + record.id, record);
      }
    }
  }));
  return grants.map(grant => ({ ...grant, record: descriptions.get(grant.entity_table + ":" + grant.entity_id) ?? null }));
}
