import { roomOptions } from "./room-options";
import type { SupabaseClient } from "@supabase/supabase-js";

// Read just the filter values under the caller's RLS. Skip repeated values
// at the page boundary (e.g. thousands of rows with the same city).
export async function propertyOptions(db: SupabaseClient, field: "city" | "building_type") {
  const values = new Set<string>();
  let after = "";
  for (;;) {
    const { data, error } = await db.from("properties").select(field)
      .gt(field, after).order(field).limit(500);
    if (error) throw error;
    if (!data.length) break;
    for (const row of data) values.add((row as Record<string, string>)[field]);
    if (data.length < 500) break;
    after = (data[data.length - 1] as Record<string, string>)[field];
  }
  return [...values];
}

export function propertyCatalogue(db: SupabaseClient, params: URLSearchParams) {
  let query = db.from("properties").select("*", { count: "exact" });
  const status = params.get("status");
  query = status ? query.eq("status", status) : query.or("status.is.null,status.neq.Неактивно");
  const direction = params.get("direction");
  if (direction === "arenda") query = query.in("deal_type", ["arenda", "Аренда", "both"]);
  if (direction === "pokupka") query = query.in("deal_type", ["pokupka", "prodaja", "Продажа", "both"]);
  if (direction === "both") query = query.eq("deal_type", "both");

  const type = params.get("type");
  if (type === "Квартира" || type === "Дом") {
    const roomCheck = type === "Квартира" ? "not.is.null" : "is.null";
    query = query.or(`property_type.eq.${type},and(or(property_type.is.null,property_type.eq.""),rooms.${roomCheck})`);
  } else if (type && type !== "all") query = query.eq("property_type", type);
  for (const field of ["city", "building_type", "bathroom"]) {
    const value = params.get(field);
    if (value) query = query.eq(field, value);
  }
  const days = params.get("days");
  if (days && ["7", "30", "90"].includes(days)) {
    query = query.gte("created_at", new Date(Date.now() - Number(days) * 86400000).toISOString());
  }
  const rooms = roomOptions(params.get("rooms") ?? "");
  if (rooms.length && type !== "Помещение" && type !== "Участок") {
    if (!type || type === "all") query = query.or('property_type.is.null,property_type.not.in.(Помещение,Помещения,Участок,Земля)');
    query = query.or(rooms.map(n => n === "5+" ? "rooms.gte.5" : "rooms.eq." + n).join(","));
  }

  // Never interpolate user input directly into PostgREST logical filters.
  const term = params.get("q")?.trim().slice(0, 120).replace(/[%_*"\\]/g, " ").trim();
  if (term) {
    const fields = ["title", "address", "complex_name", "city", "district", "property_type"];
    query = query.or(fields.map(field => `${field}.ilike."%${term}%"`).join(","));
  }
  const numeric = (key: string) => {
    const value = params.get(key);
    return value && Number.isFinite(Number(value)) ? Number(value) : null;
  };
  const yearMin = numeric("year_builtMin");
  const yearMax = numeric("year_builtMax");
  if (yearMin !== null) query = query.gte("year_built", Math.ceil(yearMin));
  if (yearMax !== null) query = query.lte("year_built", Math.floor(yearMax));
  // The filter is always in m². Convert bounds before pagination and counting.
  for (const [op, bound] of [["gte", numeric("areaMin")], ["lte", numeric("areaMax")]] as const) {
    if (bound === null) continue;
    query = query.or([
      "and(or(area_unit.is.null,area_unit.not.in.(сот,га)),area." + op + "." + bound + ")",
      "and(area_unit.eq.сот,area." + op + "." + bound / 100 + ")",
      "and(area_unit.eq.га,area." + op + "." + bound / 10000 + ")",
    ].join(","));
  }
  const min = numeric("priceMin");
  const max = numeric("priceMax");
  if (min !== null || max !== null) {
    // Both bounds must apply to the same price for a dual-purpose listing.
    const range = (field: string) => [
      min !== null && `${field}.gte.${min}`,
      max !== null && `${field}.lte.${max}`,
    ].filter(Boolean).join(",");
    if (direction === "pokupka") {
      if (min !== null) query = query.gte("price", min);
      if (max !== null) query = query.lte("price", max);
    } else {
      const single = direction === "arenda" ? "deal_type.neq.both," : "";
      query = query.or(`and(${single}${range("price")}),and(deal_type.eq.both,${range("rental_price")})`);
    }
  }
  return query;
}
