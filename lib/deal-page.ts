import type { SupabaseClient } from "@supabase/supabase-js";
import { analyticsDayBound, dealReportingTime } from "./analytics-date";
import { toISODate, todayRuAlmaty } from "./format";
import { type Deal, isClosedDeal } from "./deal-types";
import { isRentalEndingSoon } from "./rental-period";

function smartMatch(field: string | undefined | null, query: string): boolean {
  if (!query) return true;
  if (!field) return false;
  const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const cleanField = normalize(field);
  const words = normalize(query).split(/\s+/).filter(Boolean);
  return words.every(word => cleanField.includes(word));
}

const size = 50;

function filterDeals(deals: Deal[], params: URLSearchParams) {
  const searchQuery = params.get("searchQuery") || "";
  const filterClient = params.get("filterClient") || "";
  const filterDistrict = params.get("filterDistrict") || "";
  const filterRooms = params.get("filterRooms") || "";
  const filterAreaMin = params.get("filterAreaMin") || "";
  const filterAreaMax = params.get("filterAreaMax") || "";
  const filterAddress = params.get("filterAddress") || "";
  const filterJk = params.get("filterJk") || "";
  const filterBroker = params.get("filterBroker") || "";
  const filterAmountMin = params.get("filterAmountMin") || "";
  const filterAmountMax = params.get("filterAmountMax") || "";
  const filterDateFrom = params.get("filterDateFrom") || "";
  const filterDateTo = params.get("filterDateTo") || "";
  let result = deals;
  if (searchQuery) {
    result = result.filter(d =>
      smartMatch(d.name || d.client, searchQuery) || smartMatch(d.phone, searchQuery) || smartMatch(d.district, searchQuery) || smartMatch(d.broker, searchQuery) || smartMatch(d.address, searchQuery) || smartMatch(d.jk, searchQuery) || smartMatch(d.contract, searchQuery)
    );
  }
  if (filterClient) {
    result = result.filter(d => smartMatch(d.name || d.client, filterClient));
  }
  if (filterDistrict) {
    result = result.filter(d => smartMatch(d.district, filterDistrict));
  }
  if (filterRooms) result = result.filter(d => (d.rooms || "").trim().startsWith(filterRooms));
  if (filterAreaMin) result = result.filter(d => Number(d.area) >= Number(filterAreaMin));
  if (filterAreaMax) result = result.filter(d => Number(d.area) <= Number(filterAreaMax));
  if (filterAddress) {
    result = result.filter(d => smartMatch(d.address, filterAddress));
  }
  if (filterJk) {
    result = result.filter(d => smartMatch(d.jk, filterJk));
  }
  if (filterBroker) {
    result = result.filter(d => smartMatch(d.broker, filterBroker));
  }
  if (filterAmountMin) result = result.filter(d => (d.commission || 0) >= Number(filterAmountMin));
  if (filterAmountMax) result = result.filter(d => (d.commission || 0) <= Number(filterAmountMax));
  if (filterDateFrom) {
    const t = analyticsDayBound(toISODate(filterDateFrom) || "");
    if (t !== null) result = result.filter(d => dealReportingTime(d.completion_date, d.created_at) >= t);
  }
  if (filterDateTo) {
    const t = analyticsDayBound(toISODate(filterDateTo) || "", true);
    if (t !== null) result = result.filter(d => dealReportingTime(d.completion_date, d.created_at) <= t);
  }
  const sorted = result.map(deal => ({ deal, timestamp: dealReportingTime(deal.completion_date, deal.created_at) }))
    .sort((a, b) => (Number.isFinite(b.timestamp) ? b.timestamp : -Infinity) -
      (Number.isFinite(a.timestamp) ? a.timestamp : -Infinity) || b.deal.id - a.deal.id)
    .map(({ deal }) => deal);
  if (!params.has("ending")) return sorted;
  const today = toISODate(todayRuAlmaty());
  return sorted.filter(d => d.category === "arenda" && isClosedDeal(d.completed) && isRentalEndingSoon(d, today, 7))
    .sort((a, b) => (a.rental_end_date ?? "").localeCompare(b.rental_end_date ?? ""));
}

// Fetch only IDs for the current page, then hydrate its cards under the same RLS.
export async function dealPage(db: SupabaseClient, table: string, category: string, params: URLSearchParams, page: number) {
  const offset = (page - 1) * size;
  let ids: number[] | undefined;
  let total = 0;
  const advanced = [...params.keys()].some(k => !["type", "category", "page", "filterDateFrom", "filterDateTo"].includes(k));
  if (!advanced) {
    const query = db.from("crm_report_" + table).select("id", { count: "exact" }).eq("category", category);
    const from = analyticsDayBound(toISODate(params.get("filterDateFrom")));
    const to = analyticsDayBound(toISODate(params.get("filterDateTo")), true);
    if (from !== null) query.gte("report_at", new Date(from).toISOString());
    if (to !== null) query.lt("report_at", new Date(to + 1).toISOString());
    const { data, error, count } = await query.order("report_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false }).range(offset, offset + size - 1);
    if (error && !["42P01", "PGRST205"].includes(error.code)) throw error;
    if (error) console.warn("[deals] Missing reporting view", table);
    if (!error) {
      ids = (data ?? []).map(row => row.id);
      total = count ?? 0;
    }
  }
  if (!ids) {
    // Preserve multi-word matching and legacy text areas. Never scan documents or snapshots.
    const candidates: Deal[] = [];
    let lastId = 0;
    for (;;) {
      const { data, error } = await db.from(table)
        .select("id,category,name,client,phone,district,broker,address,jk,contract,rooms,area,commission,completion_date,created_at,completed,rental_start_date,rental_end_date,rental_released_at")
        .eq("category", category).gt("id", lastId).order("id").limit(1000);
      if (error) throw error;
      if (!data.length) break;
      candidates.push(...data as Deal[]);
      lastId = data[data.length - 1].id;
    }
    const matches = filterDeals(candidates, params);
    total = matches.length;
    ids = matches.slice(offset, offset + size).map(d => d.id);
  }
  if (!ids.length) return { rows: [], total, size };
  const { data, error } = await db.from(table).select("*").eq("category", category).in("id", ids);
  if (error) throw error;
  const byId = new Map(data.map(row => [row.id, row]));
  return { rows: ids.map(id => byId.get(id)).filter(Boolean), total, size };
}
