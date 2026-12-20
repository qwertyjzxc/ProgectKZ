import { after, NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";
import { ownerActivityChanges, ownerFields } from "@/lib/crm-owner-server";
import { OWNER_OBJECT_STATUS_FILTERS, OWNER_OBJECT_TYPES } from "@/lib/crm-owners";
import { logActivity } from "@/lib/activity";
import { notifyAll } from "@/lib/notify";
import { ownerListLink } from "@/lib/notify-links";
import { crmRole } from "@/lib/crm-access";
import { assertAttachmentLinks } from "@/lib/attachment-access";
import { listRecordOptions } from "@/lib/crm-record-options";

export async function GET(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const params = request.nextUrl.searchParams;
  if (params.get("catalogue") === "owners") {
    try {
      return NextResponse.json(await listRecordOptions(gate.supabase, "owners", params));
    } catch {
      return NextResponse.json({ error: "Не удалось загрузить список собственников" }, { status: 500 });
    }
  }
  const status = params.get("status") || "";
  const kind = params.get("type") || "";
  const direction = params.get("direction") || "";
  const sort = params.get("sort") || "recent";
  const broker = params.get("broker");
  const brokerId = broker ? Number(broker) : null;
  if (!["recent", "oldest", "name"].includes(sort) ||
      (brokerId !== null && (!Number.isSafeInteger(brokerId) || brokerId < 1))) {
    return NextResponse.json({ error: "Некорректная сортировка или брокер" }, { status: 400 });
  }
  if ((status && !Object.hasOwn(OWNER_OBJECT_STATUS_FILTERS, status)) ||
      (direction && !["arenda", "pokupka", "unknown"].includes(direction)) ||
      (kind && !OWNER_OBJECT_TYPES.some(value => value === kind))) {
    return NextResponse.json({ error: "Некорректный фильтр" }, { status: 400 });
  }
  const limit = Math.min(200, Math.max(1, parseInt(params.get("limit") || "100", 10) || 100));
  const offset = Math.max(0, parseInt(params.get("offset") || "0", 10) || 0);
  const base = {
    p_query: (params.get("q") || "").trim().slice(0, 100), p_kind: kind, p_status: status,
    p_direction: direction, p_limit: limit, p_offset: offset,
  };
  const { data, error } = sort !== "recent" || brokerId !== null
    ? await gate.supabase.rpc("list_catalog_owners_sorted", { ...base, p_owner_id: null, p_sort: sort, p_broker_id: brokerId })
    : await gate.supabase.rpc("list_catalog_owners", base);
  if (error) return NextResponse.json({ error: error.code === "PGRST202"
    ? "Выполните миграцию " + (sort !== "recent" || brokerId !== null ? "supabase-crm-multiple-client-deals.sql" : "supabase-crm-linked-deals.sql")
    : "Не удалось загрузить собственников" }, { status: 500 });
  return NextResponse.json(data);
}

export async function POST(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  let row: Record<string, unknown>;
  try {
    row = await ownerFields(await request.json(), true);
    assertAttachmentLinks(gate.user.id, row.documents);
  }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Проверьте данные собственника" }, { status: 400 }); }
  const role = await crmRole(gate.user.id);
  if (!role) return NextResponse.json({ error: "Нет активного профиля" }, { status: 403 });
  if (role !== "admin") { delete row.broker_id; delete row.broker; }
  row.creator_id = gate.user.id;
  const { data, error } = await serviceClient.from("owners").insert(row).select("*").single();
  if (error) return NextResponse.json({ error: "Не удалось создать собственника" }, { status: 500 });
  after(() => Promise.all([
    logActivity({ client_table: "owners", client_id: data.id, client_name: data.name, action: "create",
      message: "Добавил собственника", changes: ownerActivityChanges(null, data) }),
    notifyAll({ key: "objects_create", message: "Новый собственник: «" + data.name + "»",
      related_to: ownerListLink("owners", data.id), related_id: data.id, actorUserId: gate.user.id }),
  ]));
  return NextResponse.json(data, { status: 201 });
}
