import { NextRequest, NextResponse } from "next/server";
import { requireManager } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";
import { logActivity } from "@/lib/activity";
import { isKrishaCatalogueStatus, KRISHA_CATALOGUE_ACTIVE, krishaCatalogueStatus } from "@/lib/krisha-catalogue";

type RouteContext = { params: Promise<{ id: string }> };

function parseListingId(id: string) {
  const listingId = Number(id);
  return /^\d+$/.test(id) && Number.isSafeInteger(listingId) && listingId > 0 ? listingId : null;
}

export async function PATCH(request: NextRequest, { params }: RouteContext) {
  const gate = await requireManager();
  if (gate.denied) return gate.denied;

  const listingId = parseListingId((await params).id);
  if (!listingId) return NextResponse.json({ error: "Некорректный номер объявления" }, { status: 400 });

  const { from, to } = await request.json().catch(() => null) ?? {};
  if (!isKrishaCatalogueStatus(from) || !isKrishaCatalogueStatus(to) || from === to) {
    return NextResponse.json({ error: "Выберите допустимое действие с объявлением" }, { status: 400 });
  }

  const patch = { is_active: KRISHA_CATALOGUE_ACTIVE[to], removed_at: to === "saved" ? null : new Date().toISOString() };
  const { data: updated, error } = await serviceClient.from("objects").update(patch).eq("krisha_id", listingId)
    .eq("is_active", KRISHA_CATALOGUE_ACTIVE[from]).select("title").maybeSingle();
  if (error) {
    console.error("[krisha catalogue] update:", error.message);
    return NextResponse.json({ error: "Не удалось изменить статус объявления" }, { status: 500 });
  }

  if (!updated) {
    const { data: current, error: readError } = await serviceClient.from("objects")
      .select("is_active").eq("krisha_id", listingId).maybeSingle();
    if (readError) return NextResponse.json({ error: "Не удалось проверить статус объявления" }, { status: 500 });
    if (!current) return NextResponse.json({ error: "Объявление не найдено" }, { status: 404 });
    if (krishaCatalogueStatus(current.is_active) === to) return NextResponse.json({ status: to });
    return NextResponse.json({ error: "Статус объявления уже изменился. Откройте карточку снова." }, { status: 409 });
  }

  const message = {
    saved: "Вернул объявление в сохранённые",
    inactive: "Перенёс объявление в архив",
  }[to];
  await logActivity({ client_table: "objects", client_id: listingId, client_name: updated.title || "Krisha №" + listingId,
    action: "update", message });
  return NextResponse.json({ status: to });
}

export async function DELETE(request: NextRequest, { params }: RouteContext) {
  const gate = await requireManager();
  if (gate.denied) return gate.denied;

  const listingId = parseListingId((await params).id);
  if (!listingId) return NextResponse.json({ error: "Некорректный номер объявления" }, { status: 400 });
  const from = request.nextUrl.searchParams.get("from");
  if (!isKrishaCatalogueStatus(from)) return NextResponse.json({ error: "Укажите текущий статус объявления" }, { status: 400 });

  const { data, error } = await serviceClient.rpc("delete_crm_krisha_listing", {
    p_id: listingId,
    p_expected_active: KRISHA_CATALOGUE_ACTIVE[from],
  });
  if (error?.code === "PGRST202") {
    return NextResponse.json({ error: "Для удаления примените миграцию supabase-krisha-catalogue-delete.sql" }, { status: 503 });
  }
  if (data?.status === "linked" || error?.code === "23503") {
    return NextResponse.json({ error: "Объявление связано с записями CRM. Чтобы убрать его из рабочего списка, перенесите в архив.", code: "linked" }, { status: 409 });
  }
  if (data?.status === "changed") {
    return NextResponse.json({ error: "Статус объявления уже изменился. Откройте карточку снова.", code: "changed" }, { status: 409 });
  }
  if (data?.status === "missing") return NextResponse.json({ success: true });
  if (error || data?.status !== "deleted") {
    console.error("[krisha catalogue] delete:", error?.message || "Unexpected database response");
    return NextResponse.json({ error: "Не удалось удалить объявление" }, { status: 500 });
  }

  await logActivity({ client_table: "objects", client_id: listingId, client_name: data.title || "Krisha №" + listingId,
    action: "delete", message: "Удалил объявление из каталога" });
  return NextResponse.json({ success: true });
}
