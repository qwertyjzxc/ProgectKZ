import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/route-auth";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseKrishaListingLink, type KrishaParams } from "@/lib/krisha-links";
import { KRISHA_CATALOGUE_ACTIVE, isKrishaCatalogueStatus, type KrishaCatalogueStatus } from "@/lib/krisha-catalogue";

async function loadCatalogue(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const requestedStatus = sp.get("status");
  const status = isKrishaCatalogueStatus(requestedStatus) ? requestedStatus : "saved";
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const params: KrishaParams = {
    dealType: sp.get("dealType") || "",
    propType: sp.get("propType") || "",
    district: sp.get("district") || "",
    budgetFrom: sp.get("budgetFrom") || "",
    budgetTo: sp.get("budgetTo") || "",
    owner: sp.get("owner")?.match(/^\d+$/)?.[0] || "",
  };
  const page = Math.max(1, Math.min(10_000, parseInt(sp.get("page") || "1", 10) || 1));
  const saved = await loadFromDb(gate.supabase, params, page, (sp.get("q") || "").trim().slice(0, 2048), status);
  return saved
    ? NextResponse.json({ ...saved, source: "db" })
    : NextResponse.json({ error: "Не удалось загрузить сохранённые объявления" }, { status: 502 });
}

export const GET = loadCatalogue;
export const POST = loadCatalogue;

const DB_PAGE_SIZE = 20;

async function loadFromDb(supabase: SupabaseClient, params: KrishaParams, page: number, search: string, status: KrishaCatalogueStatus) {
  try {
    const from = (page - 1) * DB_PAGE_SIZE;
    let q = supabase.from("objects").select("*", { count: "exact" }).eq("is_active", KRISHA_CATALOGUE_ACTIVE[status]);
    if (params.dealType) q = q.eq("deal_type", params.dealType);
    if (params.propType) q = q.eq("prop_type", params.propType);
    const district = (params.district || "").trim().replace(/[%_,()\\]/g, " ");
    if (district) q = q.or(`district.ilike.%${district}%,address.ilike.%${district}%`);
    const from$ = Number(params.budgetFrom);
    const to$ = Number(params.budgetTo);
    if (from$ > 0) q = q.gte("price", from$);
    if (to$ > 0) q = q.lte("price", to$);
    if (params.owner) q = q.eq("owner_id", Number(params.owner));
    const term = search.slice(0, 120).replace(/[%_,()"\\]/g, " ").trim();
    const listing = parseKrishaListingLink(search);
    if (listing) {
      q = q.eq("krisha_id", listing.id);
    } else if (/^\d+$/.test(term) && Number.isSafeInteger(Number(term))) {
      q = q.eq("krisha_id", Number(term));
    } else if (term) {
      q = q.or(`title.ilike."%${term}%",address.ilike."%${term}%"`);
    }
    if (status !== "saved") q = q.order("removed_at", { ascending: false, nullsFirst: false });
    const { data, count, error } = await q
      .order(status === "saved" ? "created_at" : "last_seen_at", { ascending: false, nullsFirst: false })
      .order("id", { ascending: false })
      .range(from, from + DB_PAGE_SIZE - 1);
    if (error || !data) return null;
    return {
      items: data,
      total: count ?? 0,
      page,
      totalPages: Math.max(1, Math.ceil((count ?? 0) / DB_PAGE_SIZE)),
      syncedAt: null,
    };
  } catch {
    return null;
  }
}
