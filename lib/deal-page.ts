import { roomOptions } from "./room-options";
import type { SupabaseClient } from "@supabase/supabase-js";
import { analyticsDayBound, dealReportingTime, orderedDays } from "./analytics-date";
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

function contractSerial(value?: string) {
  const text = value?.trim();
  const match = text?.match(/^№\s*(\d{1,12})(?:\/|$)/) ?? text?.match(/^(\d{1,4})$/);
  return match ? Number(match[1]) || null : null;
}

function filterDeals(deals: Deal[], params: URLSearchParams, from: number | null, to: number | null) {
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
  const wanted = roomOptions(filterRooms);
  if (wanted.length) result = result.filter(d => roomOptions(String(d.rooms || "")).some(n => wanted.includes(n)));
  if (filterAreaMin || filterAreaMax) {
    result = result.filter(d => {
      const raw = String(d.area ?? "").trim().replace(",", ".");
      if (!/^[0-9]+([.][0-9]+)?$/.test(raw)) return false;
      const land = d.category === "pokupka" && ["Земля", "Участок", "Земельный участок"].includes(d.type);
      const factor = land && d.area_unit === "га" ? 10000 : land && d.area_unit === "сот" ? 100 : 1;
      const area = Number(raw) * factor;
      return (!filterAreaMin || area >= Number(filterAreaMin)) && (!filterAreaMax || area <= Number(filterAreaMax));
    });
  }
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
  const sorted = result.map(deal => ({ deal, timestamp: dealReportingTime(deal.completion_date, deal.created_at) }))
    .filter(({ timestamp }) => (from === null || timestamp >= from) && (to === null || timestamp <= to))
    .sort((a, b) => (Number.isFinite(b.timestamp) ? b.timestamp : -Infinity) -
      (Number.isFinite(a.timestamp) ? a.timestamp : -Infinity) || b.deal.id - a.deal.id)
    .map(({ deal }) => deal);
  let rows = sorted;
  if (params.has("ending")) {
    const today = toISODate(todayRuAlmaty());
    rows = sorted.filter(d => d.category === "arenda" && isClosedDeal(d.completed) && isRentalEndingSoon(d, today, 7))
      .sort((a, b) => (a.rental_end_date ?? "").localeCompare(b.rental_end_date ?? ""));
  }
  const order = params.get("contractOrder");
  if (order !== "desc" && order !== "asc") return rows;
  // Stable sort preserves the usual date order for equal or missing numbers.
  return rows.map(deal => ({ deal, serial: contractSerial(deal.contract) }))
    .sort((a, b) => {
      if (a.serial === null) return b.serial === null ? 0 : 1;
      if (b.serial === null) return -1;
      return order === "desc" ? b.serial - a.serial : a.serial - b.serial;
    })
    .map(row => row.deal);
}

// Fetch only IDs for the current page, then hydrate its cards under the same RLS.
export async function dealPage(db: SupabaseClient, table: string, category: string, params: URLSearchParams, page: number, signal?: AbortSignal) {
  const [firstDay, lastDay] = orderedDays(toISODate(params.get("filterDateFrom")), toISODate(params.get("filterDateTo")));
  const from = analyticsDayBound(firstDay);
  const to = analyticsDayBound(lastDay, true);
  const offset = (page - 1) * size;
  let ids: number[] | undefined;
  let total = 0;
  const advancedFilters = [...params.keys()].some(k => !["type", "category", "page", "filterDateFrom", "filterDateTo", "contractOrder"].includes(k));
  const advanced = advancedFilters || params.has("contractOrder");
  if (advanced) {
    const request = db.rpc("crm_filtered_deals_page", {
      p_table: table, p_category: category, p_filters: Object.fromEntries(params),
      p_from: from === null ? null : new Date(from).toISOString(),
      p_to: to === null ? null : new Date(to).toISOString(), p_offset: offset,
    });
    if (signal) request.abortSignal(signal);
    const { data, error } = await request;
    if (error && error.code !== "PGRST202") throw error;
    if (!error) {
      ids = data.ids;
      total = data.total;
    }
  } else {
    const query = db.from("crm_report_" + table).select("id", { count: "exact" }).eq("category", category);
    if (from !== null) query.gte("report_at", new Date(from).toISOString());
    if (to !== null) query.lt("report_at", new Date(to + 1).toISOString());
    if (signal) query.abortSignal(signal);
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
    let expected: number | null = null;
    for (;;) {
      const batch = db.from(table)
        .select("id,category,type,name,client,phone,district,broker,address,jk,contract,rooms,area,area_unit,commission,completion_date,created_at,completed,rental_start_date,rental_end_date,rental_released_at", lastId ? {} : { count: "exact" })
        .eq("category", category).gt("id", lastId).order("id").limit(1000);
      if (signal) batch.abortSignal(signal);
      const { data, error, count } = await batch;
      if (error) throw error;
      if (count !== null) expected = count;
      if (!data.length) break;
      candidates.push(...data as Deal[]);
      if (expected !== null && candidates.length >= expected) break;
      lastId = data[data.length - 1].id;
    }
    const matches = filterDeals(candidates, params, from, to);
    total = matches.length;
    ids = matches.slice(offset, offset + size).map(d => d.id);
  }
  if (!ids.length) return { rows: [], total, size };
  const cards = db.from(table).select("*").eq("category", category).in("id", ids);
  if (signal) cards.abortSignal(signal);
  const { data, error } = await cards;
  if (error) throw error;
  const byId = new Map(data.map(row => [row.id, row]));
  return { rows: ids.map(id => byId.get(id)).filter(Boolean), total, size };
}
