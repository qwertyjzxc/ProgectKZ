import { after, NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";
import { cleanParticipants, computeSplit, validateParticipants } from "@/lib/deal-split";
import { dealListLink } from "@/lib/notify-links";
import { notifyAll } from "@/lib/notify";
import { formatMoney, toISODate } from "@/lib/format";
import { OWN_KRISHA_PROFILE_ID } from "@/lib/krisha-filters";
import { isOwnedStorageName } from "@/lib/upload-guard";
import { listRecordOptions } from "@/lib/crm-record-options";
import { catalogDirection, parseDealObjectRef } from "@/lib/deal-object-catalog";
import { readRentalPeriod } from "@/lib/rental-period";

const typeKeys: Record<string, string> = { deals_kvartiry: "kvartiry", deals_pomescheniya: "pomescheniya", deals_zemlya: "zemlya" };

function money(value: unknown) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
}

function trim(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function isDealDocument(url: unknown, userId: string) {
  if (typeof url !== "string") return false;
  try {
    const parsed = new URL(url);
    return parsed.origin === new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "").origin &&
      /^\/storage\/v1\/object\/public\/deal-documents\/[^/]+$/.test(parsed.pathname) &&
      isOwnedStorageName(userId, url);
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest) {
  const gate = await requireAdmin();
  if (gate.denied) return gate.denied;
  const search = request.nextUrl.searchParams;
  const table = search.get("catalogue");
  if (table === "properties" || table === "objects") {
    try {
      return NextResponse.json(await listRecordOptions(gate.supabase, table, search, false, true));
    } catch (error) {
      console.error("[deals/complete] catalogue", error);
      return NextResponse.json({ error: "Не удалось загрузить каталог" }, { status: 500 });
    }
  }
  const ref = parseDealObjectRef(search.get("source"), search.get("id"));
  const category = catalogDirection(search.get("category"));
  if (!ref || !category) return NextResponse.json({ error: "Выберите объект сделки" }, { status: 400 });
  const { data, error } = await serviceClient.rpc("crm_catalog_deal_object", {
    p_source: ref.source, p_ref: ref.id, p_category: category, p_lock: false,
  });
  if (error) return NextResponse.json({ error: error.code === "P0001" ? error.message : "Не удалось загрузить объект сделки" },
    { status: error.code === "P0001" ? 409 : 500 });
  return NextResponse.json({
    title: data.title, address: data.address, owner: { id: data.crm_owner_id, name: data.owner_name },
  });
}

export async function POST(request: NextRequest) {
  const gate = await requireAdmin();
  if (gate.denied) return gate.denied;
  const body = await request.json().catch(() => null);
  if (!body || !Number.isSafeInteger(body.clientId) || body.clientId < 1 ||
      !["arenda", "prodaja"].includes(body.clientCategory)) {
    return NextResponse.json({ error: "Укажите клиента" }, { status: 400 });
  }
  if (typeof body.key !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.key)) {
    return NextResponse.json({ error: "Некорректный номер операции" }, { status: 400 });
  }
  const amount = money(body.amount);
  const commission = money(body.commission);
  const expenses = money(body.expenses);
  const date = toISODate(body.completionDate);
  if (!amount || commission === null || !date) {
    return NextResponse.json({ error: "Укажите дату завершения, сумму сделки и комиссию" }, { status: 400 });
  }
  if (body.expenses != null && expenses === null) return NextResponse.json({ error: "Проверьте сумму расходов" }, { status: 400 });
  const object = parseDealObjectRef(body.object?.source, body.object?.id);
  if (!object) {
    return NextResponse.json({ error: "Выберите объект сделки" }, { status: 400 });
  }
  const rental = body.clientCategory === "arenda" ? readRentalPeriod(body.rentalStart, body.rentalEnd) : null;
  if (body.clientCategory === "arenda" && !rental) {
    return NextResponse.json({ error: "Укажите корректные даты начала и окончания аренды" }, { status: 400 });
  }
  let split = null;
  if (body.participants !== undefined) {
    const parts = cleanParticipants(body.participants);
    const error = validateParticipants(parts);
    if (error) return NextResponse.json({ error }, { status: 400 });
    split = computeSplit(commission, parts);
  }
  const documents = Array.isArray(body.documents) ? body.documents as Array<{ name?: unknown; url?: unknown }> : [];
  if (documents.some(file => !file || !isDealDocument(file.url, gate.user.id))) {
    return NextResponse.json({ error: "Проверьте вложения сделки" }, { status: 400 });
  }
  const { data, error } = await serviceClient.rpc("crm_complete_deal_with_rental", {
    p_client_table: body.clientCategory === "prodaja" ? "clients_prodaja" : "clients_arenda",
    p_client_id: body.clientId,
    p_key: body.key,
    p_actor: gate.user.id,
    p_own_krisha_profile: OWN_KRISHA_PROFILE_ID,
    p_input: {
      object,
      ...rental,
      expected_owner_id: Number.isSafeInteger(body.expectedOwnerId) ? body.expectedOwnerId : null,
      broker_id: Number.isSafeInteger(body.brokerId) ? body.brokerId : null,
      amount,
      commission,
      expenses,
      commission_split: split,
      completion_date: date,
      contract: trim(body.contract, 150),
      contract_date: toISODate(body.contractDate),
      contract_status: trim(body.contractStatus, 50),
      payment: trim(body.payment, 50),
      notes: trim(body.notes, 5000),
      documents: JSON.stringify(documents.map(file => ({ name: trim(file.name, 250), url: trim(file.url, 2000) }))),
    },
  });
  if (error) {
    if (error.code === "P0001" || error.code === "22007" || error.code === "22008") {
      return NextResponse.json({ error: error.code === "P0001" ? error.message : "Проверьте дату сделки и договора" }, { status: 400 });
    }
    console.error("[deals/complete]", error);
    const message = error.code === "PGRST202"
      ? "Выполните миграцию supabase-crm-rental-periods.sql в Supabase SQL Editor"
      : "Не удалось завершить сделку";
    return NextResponse.json({ error: message }, { status: 500 });
  }
  if (!data.replayed) {
    after(() => notifyAll({
      key: "deals_create",
      message: "Завершена сделка: «" + data.name + "» — " + formatMoney(amount),
      related_to: dealListLink(typeKeys[data.table], data.category, data.id),
      related_id: data.id,
      actorUserId: gate.user.id,
    }));
  }
  return NextResponse.json(data, { status: data.replayed ? 200 : 201 });
}
