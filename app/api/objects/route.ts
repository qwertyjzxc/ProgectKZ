import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireCronOrAdmin, requireUser } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";
import { upsertWithColumnFallback } from "@/lib/supabase-column-fallback";
import { fetchAllKrishaListings, MAX_KRISHA_PAGES, OWN_KRISHA_PROFILE_ID, type KrishaParams } from "@/lib/krisha";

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
  const { denied } = await requireCronOrAdmin(request);
  if (denied) return denied;
  if (process.env.KRISHA_IMPORT_ENABLED !== "true") {
    return NextResponse.json({ error: "Импорт Krisha выключен в настройках сервера" }, { status: 503 });
  }
  try {
    const body = await request.json().catch(() => ({}));
    const params: KrishaParams = {
      dealType: String(body.dealType || ""),
      propType: String(body.propType || ""),
      district: String(body.district || ""),
      rooms: body.rooms ? String(body.rooms) : "",
      budgetFrom: String(body.budgetFrom || ""),
      budgetTo: String(body.budgetTo || ""),
    };
    const pages = Math.max(1, Math.min(MAX_KRISHA_PAGES, parseInt(String(body.pages || "1"), 10) || 1));

    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        const send = (payload: unknown) =>
          controller.enqueue(encoder.encode(JSON.stringify(payload) + "\n"));

        try {
          const runStarted = new Date().toISOString();
          const batch = await fetchAllKrishaListings(params, pages, async ({ page, totalPages, items }) => {
            if (items.length > 0) {
              const rows = items.map(it => ({ ...it, is_active: true, last_seen_at: runStarted, removed_at: null }));
              const { error } = await upsertWithColumnFallback(serviceClient, "objects", rows as unknown as Array<Record<string, unknown>>, "krisha_id");
              if (error) throw new Error((error as { message?: string }).message || "Ошибка записи объявлений");
            }
            send({ type: "progress", page, totalPages, items });
          });
          send({ type: "done", imported: batch.items.length, pagesFetched: batch.pagesFetched, totalPages: batch.totalPages });
        } catch (e) {
          send({ type: "error", message: e instanceof Error ? e.message : "Ошибка загрузки с Krisha.kz" });
        } finally {
          controller.close();
        }
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Ошибка загрузки с Krisha.kz" },
      { status: 500 }
    );
  }
}
