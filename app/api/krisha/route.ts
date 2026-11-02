import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/route-auth";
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
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Ошибка загрузки с Krisha.kz" },
      { status: 502 }
    );
  }
}
