import { normalizeContractStatus } from "@/lib/contract-status";
import { resolveDealParticipants } from "@/lib/deal-participants";
import { contractForWrite } from "@/lib/contract-number";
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
import { catalogDirection, dealObjectPreview, parseDealObjectRef } from "@/lib/deal-object-catalog";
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
      return NextResponse.json(await listRecordOptions(gate.supabase, table, search, false, true, true));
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
  return NextResponse.json(dealObjectPreview(data));
}

export async function POST(request: NextRequest) {
  const gate = await requireAdmin();
  if (gate.denied) return gate.denied;
  const body = await request.json().catch(() => null);
  if (!body || !Number.isSafeInteger(body.clientId) || body.clientId < 1 ||
      !["arenda", "prodaja"].includes(body.clientCategory)) {
    return NextResponse.json({ error: "Укажите клиента" }, { status: 400 });
  }
  const entries = body.objects === undefined ? [body] : body.objects;
  if (!Array.isArray(entries) || !entries.length || entries.length > 20) {
    return NextResponse.json({ error: "Выберите от 1 до 20 объектов сделки" }, { status: 400 });
  }
  if (entries.some(entry => !entry || typeof entry.key !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(entry.key))) {
    return NextResponse.json({ error: "Некорректный номер операции" }, { status: 400 });
  }
  const date = toISODate(body.completionDate);
  if (!date) {
    return NextResponse.json({ error: "Укажите дату завершения, сумму сделки и комиссию" }, { status: 400 });
  }
  let participants = null;
  if (body.participants !== undefined) {
    const parts = cleanParticipants(body.participants);
    const error = validateParticipants(parts, body.participants) ?? await resolveDealParticipants(parts);
    if (error) return NextResponse.json({ error }, { status: 400 });
    participants = parts;
  }
  const documents = Array.isArray(body.documents) ? body.documents as Array<{ name?: unknown; url?: unknown }> : [];
  if (documents.some(file => !file || !isDealDocument(file.url, gate.user.id))) {
    return NextResponse.json({ error: "Проверьте вложения сделки" }, { status: 400 });
  }
  const common = {
    broker_id: Number.isSafeInteger(body.brokerId) ? body.brokerId : null,
    completion_date: date,
    contract: contractForWrite(trim(body.contract, 150), body.contractAuto),
    contract_date: toISODate(body.contractDate),
    contract_status: normalizeContractStatus(trim(body.contractStatus, 50)),
    payment: trim(body.payment, 50),
    notes: trim(body.notes, 5000),
    documents: JSON.stringify(documents.map(file => ({ name: trim(file.name, 250), url: trim(file.url, 2000) }))),
  };
  const items: Array<{ key: string; input: typeof common & {
    object: NonNullable<ReturnType<typeof parseDealObjectRef>>;
    expected_owner_id: number | null;
    amount: number;
    commission: number;
    expenses: number | null;
    commission_split: ReturnType<typeof computeSplit> | null;
    rental_start_date?: string;
    rental_end_date?: string;
  } }> = [];
  const selection = new Set<string>();
  const keys = new Set<string>();
  for (const [index, entry] of entries.entries()) {
    const object = parseDealObjectRef(entry.object?.source, entry.object?.id);
    const amount = money(entry.amount);
    const commission = money(entry.commission);
    const expenses = money(entry.expenses);
    const rental = body.clientCategory === "arenda" ? readRentalPeriod(entry.rentalStart, entry.rentalEnd) : null;
    const prefix = "Объект " + (index + 1) + ". ";
    if (!object) return NextResponse.json({ error: prefix + "Выберите объект сделки" }, { status: 400 });
    if (!amount || commission === null) return NextResponse.json({ error: prefix + "Укажите сумму и комиссию" }, { status: 400 });
    if (entry.expenses != null && expenses === null) return NextResponse.json({ error: prefix + "Проверьте сумму расходов" }, { status: 400 });
    if (body.clientCategory === "arenda" && !rental) return NextResponse.json({ error: prefix + "Проверьте даты аренды" }, { status: 400 });
    const ref = object.source + ":" + object.id;
    if (selection.has(ref) || keys.has(entry.key)) return NextResponse.json({ error: "Каждый объект можно выбрать только один раз" }, { status: 400 });
    selection.add(ref);
    keys.add(entry.key);
    items.push({ key: entry.key, input: { ...common, object, ...rental,
      expected_owner_id: Number.isSafeInteger(entry.expectedOwnerId) ? entry.expectedOwnerId : null,
      amount, commission, expenses, commission_split: participants ? computeSplit(commission, participants) : null } });
  }
  const rpcArgs = {
    p_client_table: body.clientCategory === "prodaja" ? "clients_prodaja" : "clients_arenda",
    p_client_id: body.clientId,
    p_actor: gate.user.id,
    p_own_krisha_profile: OWN_KRISHA_PROFILE_ID,
  };
  const { data, error } = items.length === 1
    ? await serviceClient.rpc("crm_complete_deal_with_rental", { ...rpcArgs, p_key: items[0].key, p_input: items[0].input })
    : await serviceClient.rpc("crm_complete_client_deals", { ...rpcArgs, p_items: items });
  if (error) {
    if (error.code === "PT409") return NextResponse.json({ error: error.message }, { status: 409 });
    if (error.code === "P0001" || error.code === "22007" || error.code === "22008") {
      return NextResponse.json({ error: error.code === "P0001" ? error.message : "Проверьте дату сделки и договора" }, { status: 400 });
    }
    console.error("[deals/complete]", error);
    const message = error.code === "PGRST202"
      ? "Выполните миграцию " + (items.length > 1 ? "supabase-crm-multiple-client-deals.sql" : "supabase-crm-rental-periods.sql")
      : "Не удалось завершить сделку";
    return NextResponse.json({ error: message }, { status: 500 });
  }
  if (!data.replayed) {
    const deals: Array<{ name: string; table: string; category: string; id: number }> = items.length === 1 ? [data] : data.deals;
    after(() => Promise.all(deals.map((deal, i) => notifyAll({
      key: "deals_create",
      message: "Завершена сделка: «" + deal.name + "» — " + formatMoney(items[i].input.amount),
      related_to: dealListLink(typeKeys[deal.table], deal.category, deal.id),
      related_id: deal.id,
      actorUserId: gate.user.id,
    }))));
  }
  return NextResponse.json(data, { status: data.replayed ? 200 : 201 });
}
