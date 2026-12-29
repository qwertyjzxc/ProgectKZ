import { serviceClient } from "@/lib/supabase/service";
import { resolveDealParticipants } from "@/lib/deal-participants";
import { contractForWrite } from "@/lib/contract-number";
import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { logActivity, buildChanges, buildUpdateMessage, DEAL_LABELS } from "@/lib/activity";
import { notifyAll, getActorUserId } from "@/lib/notify";
import { dealListLink } from "@/lib/notify-links";
import { requireAdmin } from "@/lib/route-auth";
import { isClosedDeal } from "@/lib/deal-types";
import { cleanParticipants, validateParticipants, computeSplit, parseSplit } from "@/lib/deal-split";
import { brokerProfile } from "@/lib/crm-access";
import { catalogDirection, parseDealObjectRef } from "@/lib/deal-object-catalog";
import { rentalDate, readRentalPeriod } from "@/lib/rental-period";

const TABLE_MAP: Record<string, string> = {
  kvartiry: "deals_kvartiry",
  pomescheniya: "deals_pomescheniya",
  zemlya: "deals_zemlya",
};

function getTable(type: string | null): string {
  return TABLE_MAP[type || "kvartiry"] || "deals_kvartiry";
}

// Legacy deals can have confirmed participants without an agreed split.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin();
  if (gate.denied) return gate.denied;
  const { id } = await params;
  const type = request.nextUrl.searchParams.get("type");
  if (!type || !Object.hasOwn(TABLE_MAP, type) || !/^[1-9][0-9]*$/.test(id) || !Number.isSafeInteger(Number(id))) {
    return NextResponse.json({ error: "Проверьте сделку" }, { status: 400 });
  }
  const table = TABLE_MAP[type];
  const { data: deal, error } = await gate.supabase.from(table)
    .select("broker,broker_id,commission_split").eq("id", id).maybeSingle();
  if (error || !deal) return NextResponse.json({ error: "Не удалось загрузить сделку" }, { status: error ? 500 : 404 });
  if (deal.commission_split) return NextResponse.json({ error: "Доли уже указаны. Откройте сделку заново" }, { status: 409 });
  if (deal.broker_id || !deal.broker) return NextResponse.json([]);
  const links = await serviceClient.from("crm_deal_participation").select("profile_id")
    .eq("deal_table", table).eq("deal_id", id).eq("broker_text", deal.broker).order("profile_id");
  if (links.error) return NextResponse.json({ error: "Не удалось загрузить участников" }, { status: 500 });
  return NextResponse.json(links.data.map(row => row.profile_id));
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin();
  if (gate.denied) return gate.denied;
  const { supabase } = gate;
  const { id } = await params;
  const body = await request.json();
  if (body.expenses != null && (typeof body.expenses !== "number" || !Number.isFinite(body.expenses) || body.expenses < 0)) {
    return NextResponse.json({ error: "Проверьте сумму расходов" }, { status: 400 });
  }
  // Таблицу выбираем по dealType (ключ вкладки), а не по type: type в форме —
  // это «Квартира/Дома/Помещение», по нему таблица не определить.
  const table = getTable(body.dealType || body.type);

  const { data: existing, error: readError } = await supabase.from(table).select("*").eq("id", id).maybeSingle();
  if (readError) return NextResponse.json({ error: "Не удалось загрузить сделку" }, { status: 500 });
  if (!existing) return NextResponse.json({ error: "Сделка не найдена" }, { status: 404 });
  const closing = isClosedDeal(body.completed) && !isClosedDeal(existing.completed);
  if (isClosedDeal(existing.completed) && body.completed !== undefined && !isClosedDeal(body.completed)) {
    return NextResponse.json({ error: "Завершённая сделка хранится в истории" }, { status: 409 });
  }
  if (closing || isClosedDeal(existing.completed)) {
    const amount = body.amount === undefined ? existing.amount : body.amount;
    const commission = body.commission === undefined ? existing.commission : body.commission;
    if (!Number.isFinite(amount) || amount <= 0) return NextResponse.json({ error: "Укажите положительную сумму сделки" }, { status: 400 });
    if (!Number.isFinite(commission) || commission < 0) return NextResponse.json({ error: "Укажите комиссию или введите 0" }, { status: 400 });
    if ((closing || body.completion_date !== undefined) && !rentalDate(body.completion_date)) {
      return NextResponse.json({ error: "Укажите дату оформления сделки" }, { status: 400 });
    }
  }
  const object = parseDealObjectRef(body.object?.source, body.object?.id);
  if (closing && !object) return NextResponse.json({ error: "Выберите объект сделки из каталога" }, { status: 400 });
  const closingRental = closing && catalogDirection(existing.category) === "arenda";
  const rental = closingRental ? readRentalPeriod(body.rentalStart, body.rentalEnd) : null;
  if (closingRental && !rental) {
    return NextResponse.json({ error: "Укажите корректные даты начала и окончания аренды" }, { status: 400 });
  }

  const updateRow: Record<string, unknown> = {
    ...rental,
    name: body.name,
    client: body.client,
    amount: body.amount,
    stage: body.stage,
    date: body.date,
    ...(closing && object ? { object_ref: object.id,
      object_source: object.source === "ours" ? "INTERNAL" : "KRISHA_MARKET" } : {}),
    contract: contractForWrite(body.contract, body.contractAuto),
    contract_kind: body.contract_kind,
    phone: body.phone,
    furniture: body.furniture,
    rental_period: body.rental_period,
    who_lives: body.who_lives,
    people_count: body.people_count,
    notes: body.notes,
    completed: body.completed,
    broker: body.broker,
    layout: body.layout,
    renter_type: body.renter_type,
    payment: body.payment,
    commission: body.commission,
    expenses: body.expenses,
    documents: body.documents,
    completion_date: body.completion_date,
  };
  // Разбивка комиссии: явная правка — проверяем и пересчитываем; а если поменялась
  // только комиссия, пересчитываем суммы по сохранённым процентам, чтобы они не устарели.
  const commissionNow = body.commission !== undefined ? Number(body.commission) || 0 : Number(existing?.commission) || 0;
  if (typeof body.broker === "string" && body.broker.trim() !== existing?.broker) {
    updateRow.broker = body.broker.trim();
    updateRow.broker_id = body.broker.trim() ? await brokerProfile(body.broker) : null;
  }
  if (body.commission_split !== undefined) {
    if (body.commission_split === null) {
      updateRow.commission_split = null;
    } else {
      const rows = cleanParticipants(body.commission_split.participants);
      const splitError = validateParticipants(rows, body.commission_split.participants) ?? await resolveDealParticipants(rows);
      if (splitError) return NextResponse.json({ error: splitError }, { status: 400 });
      updateRow.commission_split = computeSplit(commissionNow, rows);
    }
  } else if (body.commission !== undefined && existing?.commission_split) {
    const saved = parseSplit(existing.commission_split);
    if (saved) updateRow.commission_split = computeSplit(commissionNow, saved.participants);
  }
  let update = supabase.from(table).update(updateRow).eq("id", id);
  if (closing) update = existing.completed == null ? update.is("completed", null) : update.eq("completed", existing.completed);
  const { data, error } = await update.select("*").maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: error.code === "P0001" || error.code === "PT409" ? 409 : 500 });
  if (!data) return NextResponse.json({ error: "Сделка уже изменилась. Откройте её заново." }, { status: 409 });

  const changes = buildChanges(existing || {}, data || {}, DEAL_LABELS);
  if (changes.length > 0) {
    const snapshot = { data, existing, changes, table, body };
    after(async () => {
      const actorUserId = await getActorUserId(supabase);
      await Promise.all([
        logActivity({
          client_table: snapshot.table,
          client_id: snapshot.data.id,
          client_name: snapshot.data.name || snapshot.existing?.name || "",
          action: "update",
          message: buildUpdateMessage(snapshot.changes),
          changes: snapshot.changes,
        }),
        notifyAll({
          key: "deals_update",
          message: "Изменена сделка: «" + (snapshot.data.name || snapshot.existing?.name || "") + "»",
          related_to: dealListLink(snapshot.body.dealType || snapshot.body.type, snapshot.data.category || snapshot.existing?.category, snapshot.data.id),
          related_id: snapshot.data.id,
          actorUserId,
        }),
      ]);
    });
  }
  return NextResponse.json(data);
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin();
  if (gate.denied) return gate.denied;
  const { supabase } = gate;
  const { id } = await params;
  const type = request.nextUrl.searchParams.get("type");
  const table = getTable(type);
  const { data: existing, error } = await supabase.from(table).select("*").eq("id", id).maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (isClosedDeal(existing?.completed)) return NextResponse.json({ error: "Завершённые сделки сохраняются в истории" }, { status: 409 });
  const [delRes, actorUserId] = await Promise.all([
    supabase.from(table).delete().eq("id", id).select("id").maybeSingle(),
    getActorUserId(supabase),
  ]);
  if (delRes.error) return NextResponse.json({ error: delRes.error.message }, { status: 500 });
  if (existing && delRes.data) {
    const row = existing;
    after(async () => {
      await Promise.all([
        logActivity({
          client_table: table,
          client_id: row.id,
          client_name: row.name || "",
          action: "delete",
          message: "Удалил сделку",
          changes: buildChanges(row, {}, DEAL_LABELS),
        }),
        notifyAll({
          key: "deals_delete",
          message: "Удалена сделка: «" + (row.name || "") + "»",
          related_to: dealListLink(type, row.category),
          actorUserId,
        }),
      ]);
    });
  }
  return NextResponse.json({ success: true });
}
