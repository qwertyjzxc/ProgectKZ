import type { SupabaseClient } from "@supabase/supabase-js";
import { GRANT_TABLES } from "@/lib/crm-access";
import type { RecordOption } from "@/lib/crm-record-picker";
import { propertyDisplayTitle } from "@/lib/property-title";
import { catalogDirection, propertyDirectionLabel, propertyPriceFor } from "@/lib/deal-object-catalog";

const CLIENT = { title: "name", info: ["address", "jk", "contract", "broker"], search: ["name", "address", "jk", "contract"] };
const DEAL = { title: "name", info: ["client", "address", "contract", "number"], search: ["name", "client", "address", "contract", "number"] };
const FIELDS = {
  clients_arenda: CLIENT, clients_prodaja: CLIENT,
  owners: { title: "name", info: ["object_details", "legacy_data", "broker"],
    search: ["name", "phone", "object_details->>address", "object_details->>jk", "legacy_data->>address", "legacy_data->>jk"] },
  properties: { title: "title", info: ["address", "complex_name", "district", "city", "property_type", "status"], search: ["address", "complex_name", "district", "city", "property_type"] },
  objects: { title: "title", info: ["address", "complex_name", "district", "prop_type", "is_active"], search: ["address", "complex_name", "district", "prop_type"] },
  deals_kvartiry: DEAL, deals_pomescheniya: DEAL, deals_zemlya: DEAL,
  tasks: { title: "title", info: ["client", "status"], search: ["title", "client"] },
} satisfies Record<(typeof GRANT_TABLES)[number] | "objects", { title: string; info: string[]; search: string[] }>;

type PickerTable = keyof typeof FIELDS;
export type GrantTable = (typeof GRANT_TABLES)[number];
type Row = Record<string, unknown>;
const PAGE_SIZE = 8;
const objectFields = ["image_url", "price", "rooms", "area", "deal_type"];

export function isGrantTable(table: unknown): table is GrantTable {
  return GRANT_TABLES.some(candidate => candidate === table);
}

function stringValue(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function recordOption(table: PickerTable, row: Row, direction?: string | null): RecordOption {
  const fields = FIELDS[table];
  const id = String(row[table === "objects" ? "krisha_id" : "id"]);
  const details = fields.info.map(field => stringValue(row[field])).filter(Boolean);
  if (table === "owners") {
    const manual = row.object_details as Row | null;
    const legacy = row.legacy_data as Row | null;
    details.unshift(stringValue(manual?.address ?? legacy?.address), stringValue(manual?.jk ?? legacy?.jk));
  }
  if (table === "objects" && row.is_active === false) details.push("В архиве CRM");
  return { table, id, title: table === "properties" || table === "objects" ? propertyDisplayTitle(row) : stringValue(row[fields.title]) || "Без названия",
    detail: [...new Set(details.filter(Boolean))].join(" · "),
    ...((table === "properties" || table === "objects") ? {
      imageUrl: stringValue(row.image_url), price: propertyPriceFor(row, direction) || undefined,
      rentalPrice: table === "properties" && row.deal_type === "both" && !direction ? Number(row.rental_price) || undefined : undefined,
      address: [stringValue(row.address), stringValue(row.complex_name)].filter(Boolean).join(" · "),
      direction: propertyDirectionLabel(row.deal_type === "both" && direction ? direction : row.deal_type),
      facts: [stringValue(row.property_type ?? row.prop_type), row.rooms ? String(row.rooms) + " комн." : "",
        row.area ? String(row.area) + (table === "properties" ? " " + (row.area_unit || "м²") : "") : ""].filter(Boolean).join(" · "),
    } : {}) };
}

function columns(table: PickerTable) {
  const fields = FIELDS[table];
  return [table === "objects" ? "krisha_id" : "id", fields.title, ...fields.info, ...((table === "properties" || table === "objects") ? objectFields : []), ...(table === "properties" ? ["rental_price", "area_unit"] : [])].join(",");
}

export async function listRecordOptions(db: SupabaseClient, table: PickerTable, params: URLSearchParams, unlinked = false, available = false, requireOwner = false) {
  const page = Math.max(1, Math.min(100_000, Number.parseInt(params.get("page") || "1", 10) || 1));
  const size = table === "properties" || table === "objects" ? 12 : PAGE_SIZE;
  const start = (page - 1) * size;
  const input = (params.get("q") || "").slice(0, 120).replace(/[%_*,()"\\]/g, " ");
  const term = Array.from(input, char => char.charCodeAt(0) < 32 ? " " : char).join("").trim();
  const direction = (available ? catalogDirection(params.get("category")) : null) || catalogDirection(params.get("direction"));
  const countSmallCatalogue = table === "properties" && direction && !term && page === 1;
  let query = db.from(table).select(columns(table), countSmallCatalogue ? { count: "exact" } : undefined);
  if (table === "owners" && params.get("section") === "property-owner") query = query.neq("status", "archived");
  if (unlinked) query = query.is("crm_owner_id", null);
  if (table === "objects") query = query.not("is_active", "is", null);
  if (available && table === "properties") query = query.eq("status", "Активно");
  if (available && table === "objects") query = query.eq("is_active", true).eq("crm_deal_status", "available");
  if (requireOwner && (table === "properties" || table === "objects")) query = query.eq("crm_owner_table", "owners").not("crm_owner_id", "is", null);
  if (direction && (table === "properties" || table === "objects")) {
    const aliases = (direction === "arenda" ? "arenda,Аренда" : "pokupka,prodaja,Продажа") + (table === "properties" ? ",both" : "");
    query = query.or("deal_type.is.null,deal_type.eq.,deal_type.in.(" + aliases + ")");
  }
  const propertyType = params.get("property_type") || "";
  if (table === "properties" || table === "objects") {
    const types: Record<string, string[]> = { "Квартира": ["Квартира", "Квартиры"], "Помещение": ["Помещение", "Помещения"], "Дом": ["Дом", "Дома"], "Участок": ["Участок", "Земля"] };
    if (Object.hasOwn(types, propertyType)) query = query.in(table === "properties" ? "property_type" : "prop_type", types[propertyType]);
  }
  if (term) {
    const terms = FIELDS[table].search.map(field => field + '.ilike."%' + term + '%"');
    if (table === "objects" && /^\d+$/.test(term) && Number.isSafeInteger(Number(term))) terms.push("krisha_id.eq." + term);
    if (table === "properties" && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(term)) terms.push("id.eq." + term);
    query = query.or(terms.join(","));
  }
  const { data, error, count } = await query.order("created_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false }).range(start, start + size);
  if (error) throw error;
  const records = data as unknown as Row[];
  return { items: records.slice(0, size).map(row => recordOption(table, row, direction)), hasNext: records.length > size,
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
