import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { logActivity, buildChanges, DEAL_LABELS } from "@/lib/activity";
import { insertWithColumnFallback } from "@/lib/supabase-column-fallback";
import { notifyAll, getActorUserId } from "@/lib/notify";
import { dealListLink } from "@/lib/notify-links";
import { formatMoney, todayRuAlmaty, toISODate } from "@/lib/format";
import { requireAdmin, requireUser } from "@/lib/route-auth";
import { normalizeDealCategory, defaultAreaUnit, CLOSED_DEAL_STATUSES } from "@/lib/deal-types";
import { cleanParticipants, validateParticipants, computeSplit } from "@/lib/deal-split";
import { brokerProfile } from "@/lib/crm-access";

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
  // Защита от выгрузки всей таблицы целиком при росте данных
  const limit = Math.min(1000, Math.max(1, parseInt(request.nextUrl.searchParams.get("limit") || "1000", 10) || 1000));
  let query = supabase.from(table).select("*");
  if (category) query = query.eq("category", normalizeDealCategory(category));
  if (id !== null) query = query.eq("id", id);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(limit);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

export async function POST(request: NextRequest) {
  const gate = await requireAdmin();
  if (gate.denied) return gate.denied;
  const { supabase } = gate;
  const body = await request.json();
  if (body.expenses != null && (typeof body.expenses !== "number" || !Number.isFinite(body.expenses) || body.expenses < 0)) {
    return NextResponse.json({ error: "Проверьте сумму расходов" }, { status: 400 });
  }
  const table = getTable(body.dealType || body.type);
  const broker = typeof body.broker === "string" ? body.broker.trim() : "";
  const row: Record<string, unknown> = {
    name: body.name,
    client: body.client || body.name,
    amount: body.amount,
    commission: body.commission || 0,
    expenses: body.expenses,
    owner_name: body.owner_name || "",
    stage: body.stage || "Первичный контакт",
    // toLocaleDateString("ru-RU") на сервере (Vercel=UTC) писал вчерашний день
    // до 05:00 по Алматы — дефолт считаем явно в Asia/Almaty.
    date: body.date || todayRuAlmaty(),
    category: normalizeDealCategory(body.category),
    type: body.type || "",
    area: body.area || "",
    address: body.address || "",
    jk: body.jk || "",
    contract: body.contract || "",
    contract_kind: body.contract_kind || "",
    phone: body.phone || "",
    district: body.district || "",
    rooms: body.rooms || "",
    furniture: body.furniture || "",
    rental_period: body.rental_period || "",
    who_lives: body.who_lives || "",
    people_count: body.people_count || 1,
    notes: body.notes || "",
    completed: body.completed || "В процессе",
    broker,
    broker_id: broker ? await brokerProfile(broker) : null,
    layout: body.layout || "",
    renter_type: body.renter_type || "",
    payment: body.payment || "",
    finishing: body.finishing || "",
    premise_type: body.premise_type || "",
    plot_type: body.plot_type || "",
    purpose: body.purpose || "",
    communications: body.communications || "",
    area_unit: body.area_unit || defaultAreaUnit(body.dealType || body.type, body.category),
    access: body.access || "",
    plot_shape: body.plot_shape || "",
    relief: body.relief || "",
    documents: body.documents || "",
    restrictions: body.restrictions || "",
    completion_date: toISODate(body.completion_date) || "",
    // Договор с клиентом из формы «Завершить сделку» (ТЗ)
    contract_date: toISODate(body.contract_date) || "",
    contract_status: body.contract_status || "",
  };
  // Совместная сделка: суммы и долю компании считаем здесь, из процентов участников
  let wantSplit = false;
  if (body.commission_split) {
    const rows = cleanParticipants(body.commission_split.participants);
    const splitError = validateParticipants(rows);
    if (splitError) return NextResponse.json({ error: splitError }, { status: 400 });
    row.commission_split = computeSplit(Number(row.commission) || 0, rows);
    wantSplit = true;
  }
  const { data, error } = await insertWithColumnFallback(supabase as unknown as { from: (table: string) => unknown }, table, row);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  // Колонки commission_split нет в БД: вставка её молча отбросила бы. Не оставляем
  // сделку без долей — откатываем и просим применить миграцию.
  if (wantSplit && data && !("commission_split" in data)) {
    await supabase.from(table).delete().eq("id", data.id);
    return NextResponse.json({ error: "В базе нет колонки commission_split. Выполните supabase-crm-upgrade.sql в Supabase SQL Editor." }, { status: 500 });
  }
  // Журнал и уведомления — после ответа
  const created = data;
  const dealLink = dealListLink(body.dealType || body.type, body.category, data.id);
  after(async () => {
    const actorUserId = await getActorUserId(supabase);
    await Promise.all([
      logActivity({
        client_table: table,
        client_id: created.id,
        client_name: created.name || "",
        action: "create",
        message: "Добавил сделку",
        changes: buildChanges({}, created, DEAL_LABELS),
      }),
      notifyAll({
        key: "deals_create",
        message: "Новая сделка: «" + (created.name || "") + "»" + (created.amount ? " — " + formatMoney(created.amount) : ""),
        related_to: dealLink,
        related_id: created.id,
        actorUserId,
      }),
    ]);
  });
  return NextResponse.json(data, { status: 201 });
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
