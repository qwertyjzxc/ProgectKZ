import { dealAreaBound } from "@/lib/deal-filter-number";
import { wholeTenge } from "@/lib/money-input";
import { dealPage } from "@/lib/deal-page";
import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { logActivity } from "@/lib/activity";
import { dealListLink } from "@/lib/notify-links";
import { getActorUserId, notifyAll } from "@/lib/notify";
import { requireAdmin, requireUser } from "@/lib/route-auth";
import { normalizeDealCategory, CLOSED_DEAL_STATUSES } from "@/lib/deal-types";

const TABLE_MAP: Record<string, string> = {
  kvartiry: "deals_kvartiry",
  pomescheniya: "deals_pomescheniya",
  zemlya: "deals_zemlya",
};

function getTable(type: string | null): string {
  return TABLE_MAP[type || "kvartiry"] || "deals_kvartiry";
}

export async function GET(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const { supabase } = gate;
  const type = request.nextUrl.searchParams.get("type");
  const category = request.nextUrl.searchParams.get("category");
  const id = request.nextUrl.searchParams.get("id");
  if (id !== null && (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)) || Number(id) < 1)) {
    return NextResponse.json({ error: "Некорректный номер сделки" }, { status: 400 });
  }
  const table = getTable(type);
  if (id === null && request.nextUrl.searchParams.has("page")) {
    const params = new URLSearchParams(request.nextUrl.searchParams);
    for (const key of ["filterAreaMin", "filterAreaMax", "filterAmountMin", "filterAmountMax"]) {
      const raw = params.get(key);
      if (raw === null) continue;
      const area = key.startsWith("filterArea");
      const value = area ? dealAreaBound(raw) : wholeTenge(raw);
      if (value === null) {
        return NextResponse.json({
          error: area ? "Укажите неотрицательную площадь в м²" : "Укажите комиссию в целых тенге",
        }, { status: 400 });
      }
      if (value) params.set(key, value);
      else params.delete(key);
    }
    const page = Number(params.get("page"));
    if (!Number.isSafeInteger(page) || page < 1 || page > 10000000) {
      return NextResponse.json({ error: "Неверная страница" }, { status: 400 });
    }
    try {
      return NextResponse.json(await dealPage(supabase, table, normalizeDealCategory(category), params, page, request.signal));
    } catch (error) {
      if (request.signal.aborted) return new NextResponse(null, { status: 499 });
      console.error("[deals] Page load failed", error);
      return NextResponse.json({ error: "Не удалось загрузить сделки" }, { status: 500 });
    }
  }
  // Защита от выгрузки всей таблицы целиком при росте данных
  const limit = Math.min(1000, Math.max(1, parseInt(request.nextUrl.searchParams.get("limit") || "1000", 10) || 1000));
  let query = supabase.from(table).select("*");
  if (category) query = query.eq("category", normalizeDealCategory(category));
  if (id !== null) query = query.eq("id", id);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(limit);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

export async function DELETE(request: NextRequest) {
  const gate = await requireAdmin();
  if (gate.denied) return gate.denied;
  const { supabase } = gate;
  const body = await request.json().catch(() => ({}));
  const table = getTable(body.type);
  const ids = Array.isArray(body.ids) ? (body.ids as unknown[]).map(Number).filter((n: number) => Number.isFinite(n) && n > 0) : [];
  if (ids.length === 0) return NextResponse.json({ error: "Нет выбранных сделок" }, { status: 400 });
  const closed = await supabase.from(table).select("id").in("id", ids).in("completed", CLOSED_DEAL_STATUSES).limit(1);
  if (closed.error) return NextResponse.json({ error: closed.error.message }, { status: 500 });
  if (closed.data.length) return NextResponse.json({ error: "Завершённые сделки сохраняются в истории" }, { status: 409 });
  const [delRes, actorUserId] = await Promise.all([
    supabase.from(table).delete().in("id", ids).select("id, name"),
    getActorUserId(supabase),
  ]);
  if (delRes.error) return NextResponse.json({ error: delRes.error.message }, { status: 500 });
  const existing = delRes.data as Array<{ id: number; name?: string }> | null;
  const deleted = existing?.length || 0;
  if (!deleted) return NextResponse.json({ success: true, deleted });
  if (ids.length === 1 && existing?.[0]) {
    const one = existing[0];
    after(async () => {
      await logActivity({
        client_table: table,
        client_id: one.id,
        client_name: one.name || "",
        action: "delete",
        message: "Удалил сделку",
      });
    });
  } else {
    after(async () => {
      await logActivity({
        client_table: table,
        client_id: 0,
        client_name: "",
        action: "delete",
        message: `Удалил ${deleted} сделок`,
      });
    });
  }
  after(async () => {
    await notifyAll({
      key: "deals_delete",
      message: ids.length === 1 && existing?.[0]?.name
        ? "Удалена сделка: «" + existing[0].name + "»"
        : `Удалено сделок: ${deleted}`,
      related_to: dealListLink(body.type, body.category),
      actorUserId,
    });
  });
  return NextResponse.json({ success: true, deleted });
}
