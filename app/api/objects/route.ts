import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/route-auth";
import { OWN_KRISHA_PROFILE_ID } from "@/lib/krisha-filters";
import { parseKrishaListingLink } from "@/lib/krisha-links";
import { resolveKrishaReference } from "@/lib/krisha-reference";

export async function GET(request: NextRequest) {
  try {
    const { denied, supabase } = await requireUser();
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

    // Одно объявление по ID — для карточки объекта по ссылке (?object=ID из поиска)
    if (krishaId > 0) {
      const { data, error } = await supabase.from("objects").select("*").eq("krisha_id", krishaId).limit(1);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      return NextResponse.json({ item: data?.[0] ?? null });
    }

    const listings = (head = false) => {
      let query = supabase.from("objects").select(head ? "id" : "*", { count: "exact", head });
      if (status === "active") query = query.eq("is_active", true);
      else if (status === "inactive") query = query.eq("is_active", false);
      else query = query.not("is_active", "is", null);
      return own ? query.eq("owner_id", OWN_KRISHA_PROFILE_ID) : query;
    };
    // Снятые — сначала недавно снятые; остальные — по дате добавления.
    const result = await listings()
      .order(status === "inactive" ? "last_seen_at" : "created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to);
    // PostgREST can return 416 for an out-of-range page with an exact count.
    const outOfRange = page > 1 && result.error?.code === "PGRST103";
    const { error, count } = outOfRange ? await listings(true) : result;
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const total = count ?? 0;
    return NextResponse.json({
      items: outOfRange ? [] : result.data,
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
