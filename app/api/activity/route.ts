import { NextRequest, NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase/service";
import { logActivity } from "@/lib/activity";
import { getPhoneVisibility, canSeePhone } from "@/lib/phone-visibility";
import { requireUser, requireAdmin, requireManager, forbidden } from "@/lib/route-auth";
import { canAccessRecord } from "@/lib/crm-access";

const CLIENT_TABLES = ["clients_arenda", "clients_prodaja"];

// Быстрые события в журнал клиента из карточки: «Отправлены объекты …»,
// «Назначен просмотр …» (ТЗ §10). Текст пишет брокер, шаблон подставляет UI.
export async function POST(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  try {
    const body = await request.json();
    const clientTable = String(body.client_table || "");
    const clientId = Number(body.client_id);
    const message = String(body.message || "").trim();
    if (!CLIENT_TABLES.includes(clientTable) || !Number.isFinite(clientId) || clientId <= 0) {
      return NextResponse.json({ error: "Не указан клиент" }, { status: 400 });
    }
    if (!message) return NextResponse.json({ error: "Пустой текст события" }, { status: 400 });
    if (!await canAccessRecord(gate.supabase, clientTable, clientId)) return forbidden();
    const saved = await logActivity({
      client_table: clientTable,
      client_id: clientId,
      client_name: String(body.client_name || ""),
      action: "event",
      message,
    }, { required: true }).then(() => true, () => false);
    if (!saved) return NextResponse.json({ error: "Не удалось сохранить событие в журнале" }, { status: 500 });
    return NextResponse.json({ success: true }, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 400 });
  }
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = request.nextUrl;
    const clientTable = searchParams.get("client_table");
    const clientId = searchParams.get("client_id");

    const gate = clientTable && clientId ? await requireUser() : await requireManager();
    if (gate.denied) return gate.denied;
    let query = gate.supabase.from("client_activity").select("*");

    if (clientTable && clientId) {
      // Значение передаём строкой: PostgREST приведёт его к типу колонки —
      // bigint (клиенты/сделки/собственники) и text (UUID объектов) оба работают
      query = query.eq("client_table", clientTable).eq("client_id", clientId);
    }

    const section = searchParams.get("section");
    if (section === "deals") {
      query = query.in("client_table", ["deals", "deals_kvartiry", "deals_pomescheniya", "deals_zemlya"]);
    } else if (section === "owners") {
      query = query.in("client_table", ["owners", "owners_kvartiry", "owners_pomescheniya", "owners_zemlya", "owners_doma"]);
    } else if (section) query = query.eq("client_table", section);
    const search = searchParams.get("search")?.trim();
    if (search) {
      const literal = search.replace(/[\\%_]/g, "\\$&").replaceAll("*", "_");
      const pattern = JSON.stringify("%" + literal + "%");
      query = query.or(["client_name", "actor_name", "message"].map(field => field + ".ilike." + pattern).join(","));
    }
    const offset = Number(searchParams.get("offset") ?? 0);
    if (!Number.isSafeInteger(offset) || offset < 0) return NextResponse.json({ error: "Неверная страница" }, { status: 400 });
    const limit = searchParams.has("offset") ? 51 : 200;
    const { data, error } = await query.order("created_at", { ascending: false }).order("id", { ascending: false })
      .range(offset, offset + limit - 1);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const rows = (data || []) as Array<Record<string, unknown> & { client_table: string; client_id: number | string; changes: Array<{ field: string; label: string; oldValue: string; newValue: string }> | null }>;

    // Чужим сотрудникам телефон в журнале не показываем, админ видит всё
    const hasClientEntries = rows.some(row => CLIENT_TABLES.includes(row.client_table));
    const vis = hasClientEntries ? await getPhoneVisibility(gate.user.id) : null;
    if (vis && !vis.isAdmin) {
      const idsByTable = new Map<string, Set<number>>();
      for (const row of rows) {
        if (!CLIENT_TABLES.includes(row.client_table)) continue;
        if (!idsByTable.has(row.client_table)) idsByTable.set(row.client_table, new Set());
        idsByTable.get(row.client_table)!.add(Number(row.client_id));
      }
      const brokerMap = new Map<string, Map<number, number>>();
      for (const [table, ids] of idsByTable) {
        const map = new Map<number, number>();
        if (ids.size > 0) {
          const { data: clients } = await serviceClient.from(table).select("id, broker_id").in("id", [...ids]);
          for (const c of clients || []) if (c.broker_id != null) map.set(Number(c.id), Number(c.broker_id));
        }
        brokerMap.set(table, map);
      }
      for (const row of rows) {
        if (!CLIENT_TABLES.includes(row.client_table)) continue;
        const broker = brokerMap.get(row.client_table)?.get(Number(row.client_id));
        if (canSeePhone(broker, vis)) continue;
        if (Array.isArray(row.changes)) {
          row.changes = row.changes.filter(ch => ch.field !== "phone");
        }
      }
    }
    return NextResponse.json(rows);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const gate = await requireAdmin();
    if (gate.denied) return gate.denied;

    const body = await request.json().catch(() => ({}));
    const ids = Array.isArray(body.ids) ? (body.ids as unknown[]).map(Number).filter((n: number) => Number.isFinite(n) && n > 0) : [];
    if (ids.length === 0) return NextResponse.json({ error: "Нет выбранных записей" }, { status: 400 });

    const { error } = await serviceClient.from("client_activity").delete().in("id", ids);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ success: true, deleted: ids.length });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 400 });
  }
}
