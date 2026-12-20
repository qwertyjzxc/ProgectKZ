import { after, NextRequest, NextResponse } from "next/server";
import { propertyDisplayTitle } from "@/lib/property-title";
import { requireUser, forbidden } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";
import { canAccessRecord, crmRole } from "@/lib/crm-access";
import { ownerActivityChanges, ownerFields, resolveOwner } from "@/lib/crm-owner-server";
import { buildUpdateMessage, logActivity } from "@/lib/activity";
import { DEAL_TABLE_MAP } from "@/lib/deal-types";
import { assertAttachmentLinks } from "@/lib/attachment-access";
import { listRecordOptions } from "@/lib/crm-record-options";
import { catalogDirection } from "@/lib/deal-object-catalog";

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const search = request.nextUrl.searchParams;
  const id = Number((await params).id);
  const legacyCategory = search.get("category") || "";
  const section = search.get("section");
  const catalogue = search.get("catalogue");
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "Собственник не найден" }, { status: 404 });

  // These reads run as the signed-in user. Owners RLS already checks crm_can_access.
  const [resolved, role] = await Promise.all([
    section === "profile" && !legacyCategory ? Promise.resolve(null)
      : section === "object-options" && !legacyCategory
        ? gate.supabase.from("owners").select("id").eq("id", id).maybeSingle()
        : resolveOwner(id, legacyCategory, gate.supabase),
    section === "object-options" && catalogue === "objects" ? crmRole(gate.user.id) : Promise.resolve(null),
  ]);
  const owner = resolved?.data;
  const error = resolved?.error;
  if (error) return NextResponse.json({ error: "Не удалось загрузить собственника" }, { status: 500 });
  if (resolved && !owner) return NextResponse.json({ error: "Собственник не найден" }, { status: 404 });
  if (section === "profile") {
    const { data, error: statusError } = await gate.supabase.rpc("list_catalog_owners", {
      p_query: "", p_kind: "", p_status: "", p_direction: "", p_limit: 1, p_offset: 0, p_owner_id: owner?.id ?? id,
    });
    if (statusError) return NextResponse.json({ error: "Не удалось загрузить статусы собственника" }, { status: 500 });
    const profile = data?.[0] ?? owner;
    return profile ? NextResponse.json({ owner: profile }) : NextResponse.json({ error: "Собственник не найден" }, { status: 404 });
  }
  if (section === "object-options") {
    if (catalogue !== "properties" && catalogue !== "objects") {
      return NextResponse.json({ error: "Выберите источник объекта" }, { status: 400 });
    }
    if (catalogue === "objects" && role !== "admin" && role !== "manager") return forbidden();
    try {
      return NextResponse.json(await listRecordOptions(gate.supabase, catalogue, search, true));
    } catch (error) {
      console.error("[owner object options]", error);
      return NextResponse.json({ error: "Не удалось загрузить объекты" }, { status: 500 });
    }
  }
  if (!owner) return NextResponse.json({ error: "Собственник не найден" }, { status: 404 });

  const [properties, krisha, dealGroups] = await Promise.all([
    gate.supabase.from("properties").select("id,address,complex_name,district,city,rooms,area,area_unit,price,rental_price,property_type,status,deal_type,crm_deal_status")
      .eq("crm_owner_table", "owners").eq("crm_owner_id", owner.id).order("id"),
    gate.supabase.from("objects").select("krisha_id,address,complex_name,district,rooms,area,price,prop_type,is_active,deal_type,crm_deal_status")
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
        source: "ours", id: p.id, title: propertyDisplayTitle(p), address: [p.address, p.complex_name].filter(Boolean).join(" · "), type: p.property_type, price: p.price, rentalPrice: p.rental_price,
        details: [p.property_type, p.rooms ? p.rooms + " комн." : "", p.area ? p.area + " " + (p.area_unit || "м²") : "", p.district].filter(Boolean).join(" · "),
        direction: p.deal_type === "both" ? "both" : catalogDirection(p.deal_type) ?? (p.status === "Сдано" ? "arenda" : p.status === "Продано" ? "pokupka" : null),
        status: p.status || "Неактивно",
        archived: !["Активно", "Сдано", "Продано"].includes(p.status),
      })),
      ...(krisha.data || []).map(p => ({
        source: "krisha", id: String(p.krisha_id), title: propertyDisplayTitle(p), address: [p.address, p.complex_name].filter(Boolean).join(" · "), type: p.prop_type, price: p.price,
        details: [p.prop_type, p.rooms, p.area, p.district].filter(Boolean).join(" · "),
        direction: catalogDirection(p.deal_type) ?? (p.crm_deal_status === "rented" ? "arenda" : p.crm_deal_status === "sold" ? "pokupka" : null), archived: !p.is_active,
        status: p.crm_deal_status === "rented" ? "Сдано" : p.crm_deal_status === "sold" ? "Продано" : p.is_active ? "Активно" : "В архиве",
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
  if (typeof objectId !== "string" || !["link", "unlink", "direction", "reopen"].includes(body?.action) ||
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
  const action = body.action;
  if (internal && action === "reopen") {
    const { data, error } = await serviceClient.rpc("crm_reopen_property", { p_id: objectId, p_owner_id: owner.id });
    if (error || !data) return NextResponse.json({ error: error?.message || "Объект или его статус уже изменился" }, { status: error ? 500 : 409 });
    after(() => logActivity({ client_table: "owners", client_id: owner.id, client_name: owner.name, action: "event", message: "Вернул в работу объект «" + (data.title || objectId) + "»" }));
    return NextResponse.json({ success: true });
  }
  const linking = action === "link";
  const direction = catalogDirection(body.direction);
  const availableDirection = internal ? direction : direction === "arenda" ? "Аренда" : "Продажа";
  const relation = linking ? { crm_owner_table: "owners", crm_owner_id: owner.id }
    : action === "unlink" ? { crm_owner_table: null, crm_owner_id: null }
      : action === "direction" ? { deal_type: availableDirection }
        : internal ? { status: "Активно" } : { crm_deal_status: "available" };
  if (action === "direction" && !direction) return NextResponse.json({ error: "Выберите направление" }, { status: 400 });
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
  if (action === "reopen") query = internal ? query.eq("status", "Сдано")
    : query.eq("crm_deal_status", "rented").eq("is_active", true);
  if (action === "direction") query = internal ? query.eq("status", "Активно")
    : query.eq("crm_deal_status", "available").eq("is_active", true);
  const { data, error } = await query.select("title").maybeSingle();
  if (error) return NextResponse.json({ error: "Не удалось сохранить связь" }, { status: 500 });
  if (!data) return NextResponse.json({ error: linking
    ? "Объект не найден или уже связан с собственником" : "Объект или его статус уже изменился" }, { status: 409 });
  const messages = { link: "Связал объект", unlink: "Отвязал объект",
    direction: "Указал направление объекта", reopen: "Вернул в работу объект" } as const;
  after(() => logActivity({ client_table: "owners", client_id: owner.id, client_name: owner.name, action: "event",
    message: messages[action as keyof typeof messages] + " «" + (data.title || objectId) + "»" }));
  return NextResponse.json({ success: true });
}
