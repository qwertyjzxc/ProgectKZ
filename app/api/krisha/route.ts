import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/route-auth";
import { createClient } from "@/lib/supabase/server";
import {
  buildKrishaUrl,
  detectTotalPages,
  fetchKrishaHtml,
  parseKrishaListings,
  MAX_KRISHA_PAGES,
  type KrishaParams,
} from "@/lib/krisha";

export async function GET(request: NextRequest) {
  const { denied } = await requireUser();
  if (denied) return denied;
  const sp = request.nextUrl.searchParams;
  const params: KrishaParams = {
    dealType: sp.get("dealType") || "",
    propType: sp.get("propType") || "",
    district: sp.get("district") || "",
    jc: sp.get("jc") || "",
    rooms: sp.get("rooms") || "",
    budgetFrom: sp.get("budgetFrom") || "",
    budgetTo: sp.get("budgetTo") || "",
    owner: sp.get("owner") || "",
    areaFrom: sp.get("areaFrom") || "",
    areaTo: sp.get("areaTo") || "",
    floorFrom: sp.get("floorFrom") || "",
    floorTo: sp.get("floorTo") || "",
    yearFrom: sp.get("yearFrom") || "",
    yearTo: sp.get("yearTo") || "",
    condition: sp.get("condition") || "",
    buildingType: sp.get("buildingType") || "",
    seller: sp.get("seller") || "",
  };
  const page = Math.max(1, Math.min(MAX_KRISHA_PAGES, parseInt(sp.get("page") || "1", 10) || 1));

  try {
    const html = await fetchKrishaHtml(buildKrishaUrl(params, page));
    const dealType = params.dealType === "Аренда" ? "Аренда" : "Продажа";
    const propType = params.propType || "Квартира";
    return NextResponse.json({
      items: parseKrishaListings(html, dealType, propType),
      page,
      totalPages: detectTotalPages(html),
    });
  } catch (e) {
    const reason = e instanceof Error ? e.message : "Ошибка загрузки с Krisha.kz";
    // Krisha.kz не отвечает (например, 403 по IP) — отдаём то, что уже лежит в нашей базе
    const fallback = await loadFromDb(params, page);
    if (fallback) return NextResponse.json({ ...fallback, source: "db", reason });
    return NextResponse.json({ error: reason }, { status: 502 });
  }
}

const DB_PAGE_SIZE = 20;

// Резерв из таблицы objects, которую наполняет синхронизация. Фильтры применяются частично:
// тип сделки и недвижимости, район (по тексту), бюджет, «Наши». Остальные Krisha-фильтры
// (ЖК, комнаты, этаж, год и т.д.) без живого ответа сайта не воспроизвести.
async function loadFromDb(params: KrishaParams, page: number) {
  try {
    const supabase = await createClient();
    const from = (page - 1) * DB_PAGE_SIZE;
    let q = supabase
      .from("objects")
      .select("*", { count: "exact" })
      .eq("is_active", true)
      .eq("deal_type", params.dealType === "Аренда" ? "Аренда" : "Продажа")
      .eq("prop_type", params.propType || "Квартира");
    const district = (params.district || "").trim().replace(/[%_,()\\]/g, " ");
    if (district) q = q.or(`district.ilike.%${district}%,address.ilike.%${district}%`);
    const from$ = Number(params.budgetFrom);
    const to$ = Number(params.budgetTo);
    if (from$ > 0) q = q.gte("price", from$);
    if (to$ > 0) q = q.lte("price", to$);
    if (params.owner) q = q.eq("owner_id", Number(params.owner));
    const { data, count, error } = await q.order("created_at", { ascending: false }).range(from, from + DB_PAGE_SIZE - 1);
    if (error || !data) return null;
    const { data: latest } = await supabase.from("objects").select("last_seen_at").order("last_seen_at", { ascending: false }).limit(1);
    return {
      items: data,
      page,
      totalPages: Math.max(1, Math.ceil((count ?? 0) / DB_PAGE_SIZE)),
      syncedAt: (latest?.[0]?.last_seen_at as string | undefined) ?? null,
    };
  } catch {
    return null;
  }
}
