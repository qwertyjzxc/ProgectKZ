import { after, NextRequest, NextResponse } from "next/server";
import { requireUser, forbidden } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";
import { canAccessRecord, crmRole } from "@/lib/crm-access";
import { ownerActivityChanges, ownerFields, resolveOwner } from "@/lib/crm-owner-server";
import { buildUpdateMessage, logActivity } from "@/lib/activity";
import { DEAL_TABLE_MAP } from "@/lib/deal-types";
import { assertAttachmentLinks } from "@/lib/attachment-access";
import { listRecordOptions } from "@/lib/crm-record-options";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const search = request.nextUrl.searchParams;
  // SELECT uses the same owners access policy as the list.
  const { data: owner, error } = await resolveOwner(Number((await params).id), search.get("category") || "", gate.supabase);
  if (error) return NextResponse.json({ error: "Не удалось загрузить собственника" }, { status: 500 });
  if (!owner) return NextResponse.json({ error: "Собственник не найден" }, { status: 404 });
  if (search.get("section") === "profile") return NextResponse.json({ owner });
  if (search.get("section") === "object-options") {
    if (!await canAccessRecord(gate.supabase, "owners", owner.id)) return forbidden();
    const table = search.get("catalogue");
    if (table !== "properties" && table !== "objects") {
      return NextResponse.json({ error: "Выберите источник объекта" }, { status: 400 });
    }
    if (table === "objects") {
      const role = await crmRole(gate.user.id);
      if (role !== "admin" && role !== "manager") return forbidden();
    }
    try {
      return NextResponse.json(await listRecordOptions(gate.supabase, table, search, true));
    } catch (error) {
      console.error("[owner object options]", error);
      return NextResponse.json({ error: "Не удалось загрузить объекты" }, { status: 500 });
    }
  }

  const [properties, krisha, dealGroups] = await Promise.all([
    gate.supabase.from("properties").select("id,title,address,property_type,status")
      .eq("crm_owner_table", "owners").eq("crm_owner_id", owner.id).order("id"),
    gate.supabase.from("objects").select("krisha_id,title,address,prop_type,is_active")
      .eq("crm_owner_table", "owners").eq("crm_owner_id", owner.id).order("id"),
    Promise.all(Object.entries(DEAL_TABLE_MAP).map(async ([type, table]) => ({
      type, ...await gate.supabase.from(table).select("id,name,category,amount,completion_date,date")
        .eq("owner_table", "owners").eq("owner_id", owner.id).order("created_at", { ascending: false }),
    }))),
  ]);
  if (properties.error || krisha.error || dealGroups.some(group => group.error)) {
    return NextResponse.json({ error: "Не удалось загрузить связи собственника" }, { status: 500 });
  }
  return NextResponse.json({
    ...(search.get("section") === "relations" ? {} : { owner, canViewDeals: true }),
    objects: [
      ...(properties.data || []).map(p => ({
        source: "ours", id: p.id, title: p.title, address: p.address, type: p.property_type, active: p.status === "Активно",
      })),
      ...(krisha.data || []).map(p => ({
        source: "krisha", id: String(p.krisha_id), title: p.title, address: p.address, type: p.prop_type, active: p.is_active,
      })),
    ],
    deals: dealGroups.flatMap(({ type, data }) => (data || []).map(deal => ({
      id: deal.id, type, title: deal.name, category: deal.category, amount: deal.amount, date: deal.completion_date || deal.date,
    }))),
  });
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const { data: owner, error: readError } = await resolveOwner(Number((await params).id), request.nextUrl.searchParams.get("category") || "");
  if (readError) return NextResponse.json({ error: "Не удалось загрузить собственника" }, { status: 500 });
  if (!owner) return NextResponse.json({ error: "Собственник не найден" }, { status: 404 });
  if (!await canAccessRecord(gate.supabase, "owners", owner.id)) return forbidden();
  let row: Record<string, unknown>;
  try {
    row = await ownerFields(await request.json(), false);
    assertAttachmentLinks(gate.user.id, row.documents, owner.documents);
  }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Проверьте данные собственника" }, { status: 400 }); }
  if ("broker_id" in row && await crmRole(gate.user.id) !== "admin") { delete row.broker_id; delete row.broker; }
  if (!Object.keys(row).length) return NextResponse.json(owner);
  const { data, error } = await serviceClient.from("owners").update(row).eq("id", owner.id).select("*").single();
  if (error) return NextResponse.json({ error: "Не удалось сохранить собственника" }, { status: 500 });
  const changes = ownerActivityChanges(owner, data);
  if (changes.length) {
    after(() => logActivity({ client_table: "owners", client_id: data.id, client_name: data.name,
      action: "update", message: buildUpdateMessage(changes), changes }));
  }
  return NextResponse.json(data);
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const { data: owner, error: readError } = await resolveOwner(Number((await params).id), "");
  if (readError) return NextResponse.json({ error: "Не удалось загрузить собственника" }, { status: 500 });
  if (!owner) return NextResponse.json({ error: "Собственник не найден" }, { status: 404 });
  if (!await canAccessRecord(gate.supabase, "owners", owner.id)) return forbidden();
  const body = await request.json().catch(() => null);
  const objectId = body?.objectId;
  if (typeof objectId !== "string" || !["link", "unlink"].includes(body?.action) ||
      !((body?.source === "ours" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(objectId)) ||
        (body?.source === "krisha" && /^\d{1,15}$/.test(objectId)))) {
    return NextResponse.json({ error: "Выберите объект" }, { status: 400 });
  }
  const internal = body.source === "ours";
  if (internal) {
    if (!await canAccessRecord(gate.supabase, "properties", objectId)) return forbidden();
  } else {
    const role = await crmRole(gate.user.id);
    if (role !== "admin" && role !== "manager") return forbidden();
  }
  const linking = body.action === "link";
  const relation = linking ? { crm_owner_table: "owners", crm_owner_id: owner.id } : { crm_owner_table: null, crm_owner_id: null };
  let rowId: string | number = objectId;
  if (!internal) {
    const { data: rows, error: objectError } = await serviceClient.from("objects").select("id")
      .eq("krisha_id", objectId).order("id").limit(1);
    if (objectError) return NextResponse.json({ error: "Не удалось найти объявление" }, { status: 500 });
    if (!rows?.[0]) return NextResponse.json({ error: "Объявление не найдено" }, { status: 404 });
    rowId = rows[0].id;
  }
  let query = serviceClient.from(internal ? "properties" : "objects").update(relation)
    .eq("id", rowId);
  query = linking ? query.is("crm_owner_id", null) : query.eq("crm_owner_table", "owners").eq("crm_owner_id", owner.id);
  const { data, error } = await query.select("title").maybeSingle();
  if (error) return NextResponse.json({ error: "Не удалось сохранить связь" }, { status: 500 });
  if (!data) return NextResponse.json({ error: linking
    ? "Объект не найден или уже связан с собственником" : "Связь с объектом не найдена" }, { status: 409 });
  after(() => logActivity({ client_table: "owners", client_id: owner.id, client_name: owner.name, action: "event",
    message: (linking ? "Связал объект" : "Отвязал объект") + " «" + (data.title || objectId) + "»" }));
  return NextResponse.json({ success: true });
}
