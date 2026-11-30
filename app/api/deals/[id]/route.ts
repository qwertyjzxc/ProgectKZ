import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { updateWithColumnFallback } from "@/lib/supabase-column-fallback";
import { logActivity, buildChanges, buildUpdateMessage, DEAL_LABELS } from "@/lib/activity";
import { notifyAll, getActorUserId } from "@/lib/notify";
import { dealListLink } from "@/lib/notify-links";
import { requireAdmin } from "@/lib/route-auth";
import { isClosedDeal, normalizeDealCategory } from "@/lib/deal-types";
import { cleanParticipants, validateParticipants, computeSplit, parseSplit } from "@/lib/deal-split";
import { brokerProfile } from "@/lib/crm-access";

const TABLE_MAP: Record<string, string> = {
  kvartiry: "deals_kvartiry",
  pomescheniya: "deals_pomescheniya",
  zemlya: "deals_zemlya",
};

function getTable(type: string | null): string {
  return TABLE_MAP[type || "kvartiry"] || "deals_kvartiry";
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

  const { data: existing } = await supabase.from(table).select("*").eq("id", id).maybeSingle();

  const updateRow: Record<string, unknown> = {
    name: body.name,
    client: body.client,
    amount: body.amount,
    stage: body.stage,
    date: body.date,
    category: body.category === undefined ? undefined : normalizeDealCategory(body.category),
    type: body.type,
    area: body.area,
    address: body.address,
    jk: body.jk,
    contract: body.contract,
    contract_kind: body.contract_kind,
    phone: body.phone,
    district: body.district,
    rooms: body.rooms,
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
    owner_name: body.owner_name,
    finishing: body.finishing,
    premise_type: body.premise_type,
    plot_type: body.plot_type,
    purpose: body.purpose,
    communications: body.communications,
    area_unit: body.area_unit,
    access: body.access,
    plot_shape: body.plot_shape,
    relief: body.relief,
    documents: body.documents,
    restrictions: body.restrictions,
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
      const splitError = validateParticipants(rows);
      if (splitError) return NextResponse.json({ error: splitError }, { status: 400 });
      updateRow.commission_split = computeSplit(commissionNow, rows);
    }
  } else if (body.commission !== undefined && existing?.commission_split) {
    const saved = parseSplit(existing.commission_split);
    if (saved) updateRow.commission_split = computeSplit(commissionNow, saved.participants);
  }
  const { data, error } = await updateWithColumnFallback(
    supabase as unknown as { from: (table: string) => unknown },
    table,
    updateRow,
    id
  );
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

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
