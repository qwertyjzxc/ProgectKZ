import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireUser } from "@/lib/route-auth";
import { OWN_KRISHA_PROFILE_ID } from "@/lib/krisha-filters";
import { parseKrishaListingLink } from "@/lib/krisha-links";
import { resolveKrishaReference } from "@/lib/krisha-reference";

export async function GET(request: NextRequest) {
  try {
    const { denied } = await requireUser();
    if (denied) return denied;
    const { searchParams } = request.nextUrl;
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
    const perPage = Math.max(1, Math.min(100, parseInt(searchParams.get("perPage") || "30", 10) || 30));
    const from = (page - 1) * perPage;
    const to = from + perPage - 1;
    const status = searchParams.get("status") || "active";
    // «Наши объявления» — объявления личного кабинета агентства на Krisha
    const own = searchParams.get("own") === "1";
    const krishaId = Number(searchParams.get("krisha_id") || 0);

    const supabase = await createClient();

    // Одно объявление по ID — для карточки объекта по ссылке (?object=ID из поиска)
    if (krishaId > 0) {
      const { data, error } = await supabase.from("objects").select("*").eq("krisha_id", krishaId).limit(1);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      return NextResponse.json({ item: data?.[0] ?? null });
    }

    let countQuery = supabase.from("objects").select("id", { count: "exact", head: true });
    if (status === "active") countQuery = countQuery.eq("is_active", true);
    else if (status === "inactive") countQuery = countQuery.eq("is_active", false);
    else countQuery = countQuery.not("is_active", "is", null);
    if (own) countQuery = countQuery.eq("owner_id", OWN_KRISHA_PROFILE_ID);
    const { count } = await countQuery;

    // Снятые — сначала недавно снятые; остальные — по дате добавления
    let dataQuery = supabase
      .from("objects")
      .select("*")
      .order(status === "inactive" ? "last_seen_at" : "created_at", { ascending: false })
      .range(from, to);
    if (status === "active") dataQuery = dataQuery.eq("is_active", true);
    else if (status === "inactive") dataQuery = dataQuery.eq("is_active", false);
    else dataQuery = dataQuery.not("is_active", "is", null);
    if (own) dataQuery = dataQuery.eq("owner_id", OWN_KRISHA_PROFILE_ID);
    const { data, error } = await dataQuery;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const total = count ?? 0;
    return NextResponse.json({
      items: data,
      total,
      page,
      perPage,
      totalPages: Math.max(1, Math.ceil(total / perPage)),
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 400 });
  }
}

export async function POST(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const body = await request.json().catch(() => null);
  if (!body || !Object.hasOwn(body, "krisha_url")) return NextResponse.json({ error: "Добавляйте объявления по ссылкам в CRM" }, { status: 410 });
  const link = parseKrishaListingLink(typeof body?.krisha_url === "string" ? body.krisha_url : "");
  if (!link) return NextResponse.json({ error: "Вставьте ссылку на объявление Krisha.kz" }, { status: 400 });
  const { object, error } = await resolveKrishaReference(link.id, {
    krisha_id: link.id, krisha_url: link.url, title: "Объявление Krisha №" + link.id, preview: body.preview,
  });
  if (error || !object) return NextResponse.json({ error: "Не удалось сохранить объявление" }, { status: 500 });
  if (object.is_active === false) return NextResponse.json({ error: "Объявление уже в архиве CRM. Верните его из архива." }, { status: 409 });
  return NextResponse.json({
    success: true, id: link.id,
    hasDetails: !!(object.prop_type || object.address || object.price || object.rooms || object.area),
    hasPhoto: !!object.image_url,
  });
}
