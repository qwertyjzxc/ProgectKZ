import { safeKrishaImage } from "@/lib/krisha-preview-image";
import { NextRequest, NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase/service";
import { requireAdmin, requireUser, forbidden } from "@/lib/route-auth";
import { canAccessRecord } from "@/lib/crm-access";
import { acceptsMatches } from "@/lib/client-status";
import { logActivity } from "@/lib/activity";
import { countStatuses, type ClientObjectItem, type ClientObjectSource } from "@/lib/client-objects";
import { OWN_KRISHA_PROFILE_ID } from "@/lib/krisha-filters";
import { resolveKrishaReference } from "@/lib/krisha-reference";
import { krishaListingUrl, parseKrishaListingLink } from "@/lib/krisha-links";
import { krishaCatalogueStatus } from "@/lib/krisha-catalogue";
import { listRecordOptions } from "@/lib/crm-record-options";
import { propertyDisplayTitle } from "@/lib/property-title";
import { catalogDirection, propertyPriceFor, propertySupportsDirection, dealObjectPreview, parseDealObjectRef, type DealObjectPreview } from "@/lib/deal-object-catalog";

// Связь «клиент ↔ объект» (ТЗ п.15.12 и п.16): подборка объектов клиента.
// Это не отдельный модуль, а связь между существующими «Клиентами» и «Объектами».
// Таблица закрыта для браузера (RLS без политик) — всё идёт через эти ручки.

const CLIENT_TABLES = ["clients_arenda", "clients_prodaja"];

type Row = Record<string, unknown>;

async function actorProfile(userId: string) {
  const { data } = await serviceClient.from("profiles").select("id,first_name,last_name,full_name")
    .eq("user_id", userId).order("is_active", { ascending: false }).order("id").limit(1);
  const p = data?.[0];
  return { id: p?.id ?? null, name: p ? [p.first_name, p.last_name].filter(Boolean).join(" ").trim() || p.full_name : "" };
}

const str = (v: unknown, max = 500) => String(v ?? "").slice(0, max);

export async function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const forDeal = sp.get("section") === "deal-selection";
  const gate = await (forDeal ? requireAdmin() : requireUser());
  if (gate.denied) return gate.denied;
  const clientTable = sp.get("client_table") || "";
  const clientId = Number(sp.get("client_id") || 0);
  if (!CLIENT_TABLES.includes(clientTable) || !Number.isSafeInteger(clientId) || clientId <= 0) {
    return NextResponse.json({ error: "Не указан клиент" }, { status: 400 });
  }
  if (!await canAccessRecord(gate.supabase, clientTable, clientId)) return forbidden();
  if (sp.get("section") === "object-options") {
    try {
      const catalogue = sp.get("catalogue") === "objects" ? "objects" : "properties";
      sp.set("category", clientTable === "clients_arenda" ? "arenda" : "pokupka");
      return NextResponse.json(await listRecordOptions(gate.supabase, catalogue, sp, false, true));
    } catch (error) {
      console.error("[client-objects] object options", error);
      return NextResponse.json({ error: "Не удалось загрузить каталог объектов" }, { status: 500 });
    }
  }

  const { data: links, error } = await serviceClient
    .from("client_objects")
    .select("*")
    .eq("client_table", clientTable)
    .eq("client_id", clientId)
    .is("removed_at", null)
    .order("favorite", { ascending: false })
    .order("created_at", { ascending: false });
  // Миграция ещё не применена — блок просто показывает нули, а не ломает карточку клиента
  if (error) {
    if (["42P01", "42703", "PGRST204", "PGRST205"].includes(error.code)) {
      return NextResponse.json({ items: [], counts: { picked: 0, sent: 0, viewed: 0 }, migrationMissing: true });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  const rows = (links || []) as Row[];

  const krishaIds = rows.filter(r => r.source === "krisha").map(r => Number(r.krisha_id));
  const propIds = rows.filter(r => r.source === "ours").map(r => String(r.property_id));
  const [objRes, propRes] = await Promise.all([
    krishaIds.length ? serviceClient.from("objects")
      .select("krisha_id,image_url,owner_id,prop_type,price,price_text,rooms,area,floor,address,district,complex_name,is_active,crm_deal_status")
      .in("krisha_id", krishaIds) : Promise.resolve({ data: [] as Row[], error: null }),
    propIds.length ? gate.supabase.from("properties").select("id,property_type,price,rental_price,deal_type,address,image_url,image_urls,rooms,area,area_unit,complex_name,district,city,status").in("id", propIds) : Promise.resolve({ data: [] as Row[], error: null }),
  ]);
  if (objRes.error || propRes.error) {
    console.error("[client-objects] load object details", objRes.error || propRes.error);
    return NextResponse.json({ error: "Не удалось загрузить карточки объектов" }, { status: 500 });
  }
  const objById = new Map(((objRes.data || []) as Row[]).map(o => [Number(o.krisha_id), o]));
  const propById = new Map(((propRes.data || []) as Row[]).map(o => [String(o.id), o]));

  const items: ClientObjectItem[] = rows.map(r => {
    const base = {
      id: Number(r.id),
      source: r.source as "krisha" | "ours",
      status: r.status as ClientObjectItem["status"],
      created_at: str(r.created_at),
      sent_at: (r.sent_at as string | null) ?? null,
      viewed_at: (r.viewed_at as string | null) ?? null,
      viewing_at: (r.viewing_at as string | null) ?? null,
      viewing_result: str(r.viewing_result, 2000),
      client_comment: str(r.client_comment, 2000),
      broker_comment: str(r.broker_comment, 2000),
      rejection_reason: str(r.rejection_reason, 2000),
      favorite: !!r.favorite,
      viewing_task_id: r.viewing_task_id == null ? null : Number(r.viewing_task_id),
      broker_id: r.broker_id == null ? null : Number(r.broker_id),
      added_by: str(r.added_by),
      krisha_id: r.krisha_id != null ? Number(r.krisha_id) : null,
      property_id: r.property_id != null ? String(r.property_id) : null,
    };
    if (r.source === "krisha") {
      const o = objById.get(Number(r.krisha_id));
      const catalogueStatus = krishaCatalogueStatus(o?.is_active);
      return {
        ...base,
        object_source: (r.object_source || (Number(o?.owner_id) === OWN_KRISHA_PROFILE_ID ? "KRISHA_OWN" : "KRISHA_MARKET")) as ClientObjectSource,
        title: propertyDisplayTitle(o || { krisha_id: r.krisha_id }),
        price: Number(o?.price) || 0,
        price_text: str(o?.price_text),
        rooms: /^(помещени[ея]|земля|участок)$/i.test(str(o?.prop_type)) ? "" : str(o?.rooms), area: str(o?.area), floor: str(o?.floor),
        address: str(o?.address), district: str(o?.district), complex_name: str(o?.complex_name),
        image_url: safeKrishaImage(o?.image_url),
        url: krishaListingUrl(String(r.krisha_id)),
        is_active: catalogueStatus === "saved" && (o?.crm_deal_status ?? "available") === "available",
        krisha_catalogue_status: catalogueStatus,
      };
    }
    const p = propById.get(String(r.property_id));
    const imgs = Array.isArray(p?.image_urls) ? (p?.image_urls as string[]) : [];
    return {
      ...base,
      object_source: "INTERNAL",
      title: p ? propertyDisplayTitle(p) : "Объект из базы",
      price: p ? propertyPriceFor(p, clientTable === "clients_arenda" ? "arenda" : "pokupka") : 0,
      price_text: "",
      rooms: p?.rooms && !/^(помещени[ея]|земля|участок)$/i.test(str(p.property_type)) ? p.rooms + "-комн." : "", area: p?.area ? p.area + " " + (p.area_unit || "м²") : "", floor: "",
      address: str(p?.address), district: str(p?.district), complex_name: str(p?.complex_name),
      image_url: str(p?.image_url || imgs[0], 1000),
      url: p ? "/dashboard/ours?view=" + r.property_id : "",
      is_active: !!p && p.status === "Активно" && propertySupportsDirection(p.deal_type, clientTable === "clients_arenda" ? "arenda" : "pokupka"),
    };
  });

  const result = { items, counts: countStatuses(items) };
  if (!forDeal) return NextResponse.json(result);

  const category = catalogDirection(clientTable === "clients_arenda" ? "arenda" : "prodaja");
  const candidates = items.filter(item => item.is_active);
  let suggested: { id: number; preview: DealObjectPreview } | undefined;
  for (let offset = 0; offset < candidates.length; offset += 8) {
    const checked = await Promise.all(candidates.slice(offset, offset + 8).map(async item => {
      const ref = parseDealObjectRef(item.source, String(item.source === "krisha" ? item.krisha_id : item.property_id));
      if (!ref) return null;
      const { data, error } = await serviceClient.rpc("crm_catalog_deal_object", {
        p_source: ref.source, p_ref: ref.id, p_category: category, p_lock: false,
      });
      if (error && error.code !== "P0001") throw error;
      return error ? null : { id: item.id, preview: dealObjectPreview(data) };
    })).catch(() => null);
    if (!checked) return NextResponse.json({ ...result, suggestedDealObjectId: null });
    const eligible = checked.filter(id => id !== null);
    if (eligible.length > 1 || (eligible.length && suggested)) {
      return NextResponse.json({ ...result, suggestedDealObjectId: null });
    }
    if (eligible.length) suggested = eligible[0];
  }
  return NextResponse.json({ ...result, suggestedDealObjectId: suggested?.id ?? null, suggestedDealObjectPreview: suggested?.preview });
}

// Добавить объект в подборку клиента («Отправить клиенту» в карточке Krisha).
export async function POST(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  try {
    const body = await request.json();
    const clientTable = String(body.client_table || "");
    const clientId = Number(body.client_id);
    const source = body.source === "ours" ? "ours" : "krisha";
    if (!CLIENT_TABLES.includes(clientTable) || !Number.isSafeInteger(clientId) || clientId <= 0) {
      return NextResponse.json({ error: "Выберите клиента" }, { status: 400 });
    }
    if (!await canAccessRecord(gate.supabase, clientTable, clientId)) return forbidden();

    // Клиент должен существовать — иначе в подборке повиснет ссылка в никуда
    const { data: client, error: clientError } = await serviceClient.from(clientTable).select("id,name,archived_at,completed").eq("id", clientId).limit(1);
    if (clientError) return NextResponse.json({ error: "Не удалось проверить статус клиента" }, { status: 500 });
    if (!client?.[0]) return NextResponse.json({ error: "Клиент не найден" }, { status: 404 });
    if (client[0].archived_at || !acceptsMatches(client[0].completed)) {
      return NextResponse.json({ error: "Подбор доступен только для клиентов в работе" }, { status: 409 });
    }
    const clientName = str(client[0].name);

    const who = await actorProfile(gate.user.id);
    const link: Row = { client_table: clientTable, client_id: clientId, source, status: "picked", added_by: who.name, broker_id: who.id };
    let label: string;

    if (source === "krisha") {
      const manual = body.krisha_url === undefined ? null : parseKrishaListingLink(
        typeof body.krisha_url === "string" ? body.krisha_url : "",
      );
      if (body.krisha_url !== undefined && !manual) {
        return NextResponse.json({ error: "Вставьте ссылку на объявление Krisha.kz" }, { status: 400 });
      }
      const krishaId = manual?.id ?? Number(body.krisha_id);
      if (!Number.isSafeInteger(krishaId) || krishaId <= 0) return NextResponse.json({ error: "Не указан объект" }, { status: 400 });
      link.krisha_id = krishaId;
      label = "Krisha №" + krishaId;
      const { object, error } = await resolveKrishaReference(krishaId, manual
        ? { krisha_id: manual.id, krisha_url: manual.url, title: "Объявление Krisha №" + manual.id, preview: body.preview }
        : body.listing);
      if (error) return NextResponse.json({ error: error.message }, { status: 500 });
      if (!object) return NextResponse.json({ error: "Объект не найден — обновите страницу" }, { status: 404 });
      if (object.is_active === false || (object.crm_deal_status && object.crm_deal_status !== "available")) {
        return NextResponse.json({ error: "Это объявление сейчас недоступно" }, { status: 409 });
      }
      link.object_source = Number(object.owner_id) === OWN_KRISHA_PROFILE_ID ? "KRISHA_OWN" : "KRISHA_MARKET";
    } else {
      link.object_source = "INTERNAL";
      const propertyId = String(body.property_id || "");
      if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(propertyId)) {
        return NextResponse.json({ error: "Не указан объект" }, { status: 400 });
      }
      link.property_id = propertyId;
      if (!await canAccessRecord(gate.supabase, "properties", propertyId)) return forbidden();
      const { data: prop } = await serviceClient.from("properties").select("id,property_type,address,complex_name,district,city,rooms,area,area_unit,status,deal_type").eq("id", propertyId).limit(1);
      if (!prop?.[0]) return NextResponse.json({ error: "Объект не найден" }, { status: 404 });
      if (prop[0].status !== "Активно" || !propertySupportsDirection(prop[0].deal_type, clientTable === "clients_arenda" ? "arenda" : "pokupka")) return NextResponse.json({ error: "Объект недоступен для этого направления" }, { status: 409 });
      label = "«" + propertyDisplayTitle(prop[0]) + "»";
    }

    const { data, error } = await serviceClient.from("client_objects").insert(link).select("id");
    let id = data?.[0]?.id;
    let action = "добавлен в подборку";
    if (error) {
      if (error.code === "23503" && source === "krisha") {
        return NextResponse.json({ error: "Объявление уже удалено. Обновите каталог." }, { status: 409 });
      }
      if (error.code !== "23505") {
        const missingSchema = ["42P01", "42703", "PGRST204", "PGRST205"].includes(error.code);
        return NextResponse.json({ error: missingSchema ? "Выполните миграцию supabase-crm-upgrade.sql" : error.message }, { status: 500 });
      }
      const reference = source === "krisha" ? "krisha_id" : "property_id";
      const { data: restored, error: restoreError } = await serviceClient.from("client_objects")
        .update({ removed_at: null })
        .eq("client_table", clientTable).eq("client_id", clientId).eq("source", source)
        .eq(reference, link[reference]).not("removed_at", "is", null)
        .select("id").maybeSingle();
      if (restoreError) return NextResponse.json({ error: restoreError.message }, { status: 500 });
      if (!restored) return NextResponse.json({ error: "Этот объект уже в подборке клиента «" + clientName + "»", duplicate: true }, { status: 409 });
      id = restored.id;
      action = "возвращён в подборку";
    }

    await logActivity({
      client_table: clientTable,
      client_id: clientId,
      client_name: clientName,
      action: "event",
      message: "Объект " + label + " " + action,
    });
    return NextResponse.json({ success: true, id, client_name: clientName }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 400 });
  }
}
