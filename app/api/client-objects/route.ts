import { NextRequest, NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase/service";
import { requireUser } from "@/lib/route-auth";
import { logActivity } from "@/lib/activity";
import { upsertWithColumnFallback } from "@/lib/supabase-column-fallback";
import { countStatuses, type ClientObjectItem } from "@/lib/client-objects";

// Связь «клиент ↔ объект» (ТЗ п.15.12 и п.16): подборка объектов клиента.
// Это не отдельный модуль, а связь между существующими «Клиентами» и «Объектами».
// Таблица закрыта для браузера (RLS без политик) — всё идёт через эти ручки.

const CLIENT_TABLES = ["clients_arenda", "clients_prodaja"];

type Row = Record<string, unknown>;

async function actorName(userId: string): Promise<string> {
  const { data } = await serviceClient.from("profiles").select("first_name,last_name").eq("user_id", userId).limit(1);
  const p = data?.[0];
  return p ? [p.first_name, p.last_name].filter(Boolean).join(" ").trim() : "";
}

const str = (v: unknown, max = 500) => String(v ?? "").slice(0, max);

export async function GET(request: NextRequest) {
  const { denied } = await requireUser();
  if (denied) return denied;
  const sp = request.nextUrl.searchParams;
  const clientTable = sp.get("client_table") || "";
  const clientId = Number(sp.get("client_id") || 0);
  if (!CLIENT_TABLES.includes(clientTable) || !(clientId > 0)) {
    return NextResponse.json({ error: "Не указан клиент" }, { status: 400 });
  }

  const { data: links, error } = await serviceClient
    .from("client_objects")
    .select("*")
    .eq("client_table", clientTable)
    .eq("client_id", clientId)
    .order("created_at", { ascending: false });
  // Миграция ещё не применена — блок просто показывает нули, а не ломает карточку клиента
  if (error) {
    if (/client_objects/.test(error.message)) {
      return NextResponse.json({ items: [], counts: { picked: 0, sent: 0, viewed: 0 }, migrationMissing: true });
    }
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  const rows = (links || []) as Row[];

  const krishaIds = rows.filter(r => r.source === "krisha").map(r => Number(r.krisha_id));
  const propIds = rows.filter(r => r.source === "ours").map(r => String(r.property_id));
  const [objRes, propRes] = await Promise.all([
    krishaIds.length ? serviceClient.from("objects").select("*").in("krisha_id", krishaIds) : Promise.resolve({ data: [] as Row[] }),
    propIds.length ? serviceClient.from("properties").select("id,title,price,address,image_url,image_urls,rooms,area,complex_name").in("id", propIds) : Promise.resolve({ data: [] as Row[] }),
  ]);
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
      added_by: str(r.added_by),
      krisha_id: r.krisha_id != null ? Number(r.krisha_id) : null,
      property_id: r.property_id != null ? String(r.property_id) : null,
    };
    if (r.source === "krisha") {
      const o = objById.get(Number(r.krisha_id));
      return {
        ...base,
        title: str(o?.title) || "Объявление Krisha №" + r.krisha_id,
        price: Number(o?.price) || 0,
        price_text: str(o?.price_text),
        rooms: str(o?.rooms), area: str(o?.area), floor: str(o?.floor),
        address: str(o?.address), district: str(o?.district), complex_name: str(o?.complex_name),
        image_url: str(o?.image_url, 1000),
        url: str(o?.krisha_url, 1000) || "https://krisha.kz/a/show/" + r.krisha_id,
        is_active: o ? o.is_active !== false : true,
      };
    }
    const p = propById.get(String(r.property_id));
    const imgs = Array.isArray(p?.image_urls) ? (p?.image_urls as string[]) : [];
    return {
      ...base,
      title: str(p?.title) || "Объект из базы",
      price: Number(p?.price) || 0,
      price_text: "",
      rooms: p?.rooms ? p.rooms + "-комн." : "", area: p?.area ? p.area + " м²" : "", floor: "",
      address: str(p?.address), district: "", complex_name: str(p?.complex_name),
      image_url: str(p?.image_url || imgs[0], 1000),
      url: "/dashboard/ours?view=" + r.property_id,
      is_active: true,
    };
  });

  return NextResponse.json({ items, counts: countStatuses(items) });
}

// Добавить объект в подборку клиента («Отправить клиенту» в карточке Krisha).
export async function POST(request: NextRequest) {
  const { denied, user } = await requireUser();
  if (denied || !user) return denied;
  try {
    const body = await request.json();
    const clientTable = String(body.client_table || "");
    const clientId = Number(body.client_id);
    const source = body.source === "ours" ? "ours" : "krisha";
    if (!CLIENT_TABLES.includes(clientTable) || !(clientId > 0)) {
      return NextResponse.json({ error: "Выберите клиента" }, { status: 400 });
    }

    // Клиент должен существовать — иначе в подборке повиснет ссылка в никуда
    const { data: client } = await serviceClient.from(clientTable).select("id,name").eq("id", clientId).limit(1);
    if (!client?.[0]) return NextResponse.json({ error: "Клиент не найден" }, { status: 404 });
    const clientName = str(client[0].name);

    const who = await actorName(user.id);
    const link: Row = { client_table: clientTable, client_id: clientId, source, status: "picked", added_by: who };
    let label: string;

    if (source === "krisha") {
      const krishaId = Number(body.krisha_id);
      if (!Number.isInteger(krishaId) || krishaId <= 0) return NextResponse.json({ error: "Не указан объект" }, { status: 400 });
      link.krisha_id = krishaId;
      label = "Krisha №" + krishaId;

      // Живая выдача Krisha не хранится в базе: при добавлении в подборку сохраняем
      // снимок карточки, чтобы объект остался виден и после того, как его снимут.
      const l = (body.listing || {}) as Row;
      if (Number(l.krisha_id) === krishaId) {
        const krishaUrl = String(l.krisha_url || "");
        const snapshot: Row = {
          krisha_id: krishaId,
          owner_id: l.owner_id != null ? Number(l.owner_id) || null : null,
          deal_type: str(l.deal_type, 40), prop_type: str(l.prop_type, 40),
          title: str(l.title, 300), price: Number(l.price) || 0, price_text: str(l.price_text, 100),
          rooms: str(l.rooms, 40), area: str(l.area, 40), floor: str(l.floor, 40),
          address: str(l.address, 300), description: str(l.description, 4000),
          image_url: str(l.image_url, 1000),
          krisha_url: krishaUrl.startsWith("https://krisha.kz/") ? krishaUrl : "https://krisha.kz/a/show/" + krishaId,
          district: str(l.district, 100), complex_name: str(l.complex_name, 150), listing_updated: str(l.listing_updated, 60),
        };
        // Уже известное объявление не трогаем: оно могло быть снято, а снимок — «живой»
        const { data: existing } = await serviceClient.from("objects").select("id").eq("krisha_id", krishaId).limit(1);
        if (!existing?.[0]) {
          const { error: upErr } = await upsertWithColumnFallback(serviceClient, "objects", [{ ...snapshot, is_active: true, last_seen_at: new Date().toISOString() }], "krisha_id");
          if (upErr) return NextResponse.json({ error: (upErr as { message?: string }).message || "Не удалось сохранить объект" }, { status: 500 });
        }
      } else {
        const { data: existing } = await serviceClient.from("objects").select("id").eq("krisha_id", krishaId).limit(1);
        if (!existing?.[0]) return NextResponse.json({ error: "Объект не найден — обновите страницу" }, { status: 404 });
      }
    } else {
      const propertyId = String(body.property_id || "");
      if (!/^[0-9a-f-]{36}$/i.test(propertyId)) return NextResponse.json({ error: "Не указан объект" }, { status: 400 });
      link.property_id = propertyId;
      const { data: prop } = await serviceClient.from("properties").select("id,title").eq("id", propertyId).limit(1);
      if (!prop?.[0]) return NextResponse.json({ error: "Объект не найден" }, { status: 404 });
      label = "«" + (str(prop[0].title) || "объект") + "»";
    }

    const { data, error } = await serviceClient.from("client_objects").insert(link).select("id");
    if (error) {
      // 23505 — объект уже в подборке этого клиента: не ошибка, а понятный ответ
      if ((error as { code?: string }).code === "23505") {
        return NextResponse.json({ error: "Этот объект уже в подборке клиента «" + clientName + "»", duplicate: true }, { status: 409 });
      }
      if (/client_objects/.test(error.message)) {
        return NextResponse.json({ error: "Не применена миграция supabase-krisha-clients.sql" }, { status: 500 });
      }
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    await logActivity({
      client_table: clientTable,
      client_id: clientId,
      client_name: clientName,
      action: "event",
      message: "Объект " + label + " добавлен в подборку клиенту " + clientName,
    });
    return NextResponse.json({ success: true, id: data?.[0]?.id, client_name: clientName }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 400 });
  }
}
