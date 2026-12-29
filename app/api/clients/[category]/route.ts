import { normalizeContractStatus } from "@/lib/contract-status";
import { contractForWrite } from "@/lib/contract-number";
import { NextRequest, NextResponse } from "next/server";
import { assertAttachmentLinks } from "@/lib/attachment-access";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { serviceClient } from "@/lib/supabase/service";
import { logActivity, buildChanges, fetchNextActions } from "@/lib/activity";
import { insertWithColumnFallback } from "@/lib/supabase-column-fallback";
import { notifyAll, getActorUserId } from "@/lib/notify";
import { clientListLink } from "@/lib/notify-links";
import { requireUser, requireAdmin } from "@/lib/route-auth";
import { clientBudgetError } from "@/lib/money-input";
import { brokerProfile, crmRole, resolveClientBroker } from "@/lib/crm-access";
import { todayRuAlmaty } from "@/lib/format";
import { activeClientStatus, DEAL_DONE_STATUS, newClientStatusFields } from "@/lib/client-status";

const TABLE_MAP: Record<string, string> = {
  arenda: "clients_arenda",
  prodaja: "clients_prodaja",
};

async function getTable(category: string) {
  const table = TABLE_MAP[category];
  if (!table) throw new Error("Неизвестная категория");
  const supabase = await createClient();
  return { supabase, table };
}

// ---------- Серверный список через RPC (1 хоп вместо 4) ----------
// Чистим слова: запятые/скобки и %_* нельзя отдавать в ilike-паттерны.
function cleanWord(s: string): string {
  return s.replace(/[,()"%*_.\\]/g, "").trim();
}
function splitWords(s: string | null): string[] {
  if (!s) return [];
  // Как smartMatch на клиенте: слова — последовательности букв/цифр
  return s.split(/[^\p{L}\p{N}]+/gu).map(cleanWord).filter(w => w.length > 0);
}

// DatePicker шлёт ISO (YYYY-MM-DD), а RPC принимает только DD.MM.YYYY —
// без конвертации условие в RPC не срабатывало и фильтр даты молча
// игнорировался (пользователь получал все записи).
function toRuDate(v: string | null): string | null {
  const s = (v || "").trim();
  if (!s) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (iso) return `${iso[3]}.${iso[2]}.${iso[1]}`;
  return s;
}

const LIST_DEFAULT_LIMIT = 200;
const LIST_MAX_LIMIT = 500;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ category: string }> }
) {
  try {
    const { category } = await params;
    const table = TABLE_MAP[category];
    if (!table) return NextResponse.json({ error: "Неизвестная категория" }, { status: 400 });
    const gate = await requireUser();
    if (gate.denied) return gate.denied;
    const sp = request.nextUrl.searchParams;

    // --- Режим distincts: опции фильтров (район/ЖК) на всю категорию ---
    if (sp.get("distincts") === "1") {
      const data: { district: string | null; jk: string | null }[] = [];
      for (;;) {
        const { data: rows, count, error } = await gate.supabase.from(table)
          .select("district,jk", { count: "exact" }).order("id").range(data.length, data.length + 999).abortSignal(request.signal);
        if (error) return NextResponse.json({ error: error.message }, { status: 500 });
        if (!rows?.length) break;
        data.push(...rows);
        if (count != null && data.length >= count) break;
      }
      const unique = (key: "district" | "jk") => [...new Set(data.flatMap(row =>
        String(row[key] || "").split(",").map(value => value.trim()).filter(Boolean)))].sort();
      return NextResponse.json({ districts: unique("district"), jk: unique("jk") });
    }

    const numOrNull = (v: string | null): number | null =>
      v && v.trim() !== "" && !isNaN(Number(v)) ? Number(v) : null;
    const wordsOrNull = (v: string | null): string[] | null => {
      const w = splitWords(v);
      return w.length > 0 ? w : null;
    };
    const limit = Math.min(LIST_MAX_LIMIT, Math.max(1, parseInt(sp.get("limit") || String(LIST_DEFAULT_LIMIT), 10) || LIST_DEFAULT_LIMIT));
    const offset = Math.max(0, parseInt(sp.get("offset") || "0", 10) || 0);

    const dateOrder = sp.get("dateOrder") === "asc" ? "asc" : sp.get("dateOrder") === "desc" ? "desc" : "created";
    const pageArgs = {
      p_user: gate.user.id,
      p_table: table,
      p_limit: limit,
      p_offset: offset,
      p_types: sp.get("types") || null,
      p_completed: sp.get("completed") === "Без статуса" ? null : (activeClientStatus(sp.get("completed") || "") || null),
      p_no_status: sp.get("completed") === "Без статуса",
      p_active_only: sp.get("activeOnly") !== "0",
      // В таблице можно показать закрытые карточки, не включая архив.
      p_exclude_status: sp.get("activeOnly") !== "0" && sp.get("allStatuses") !== "1" ? DEAL_DONE_STATUS : null,
      p_words: wordsOrNull(sp.get("search")),
      p_name_words: wordsOrNull(sp.get("name")),
      p_district: sp.get("district") || null,
      p_broker: sp.get("broker") || null,
      p_jk: sp.get("jk") || null,
      p_rooms: sp.get("rooms")?.trim() || null,
      p_address_words: wordsOrNull(sp.get("address")),
      p_amount_min: numOrNull(sp.get("amountMin")),
      p_amount_max: numOrNull(sp.get("amountMax")),
      p_area_min: numOrNull(sp.get("areaMin")),
      p_area_max: numOrNull(sp.get("areaMax")),
      p_date_from: toRuDate(sp.get("dateFrom")),
      p_date_to: toRuDate(sp.get("dateTo")),
    };
    const archiveOnly = sp.get("archiveOnly") === "1";
    const result = archiveOnly
      ? await serviceClient.rpc("crm_clients_page_v3", { ...pageArgs, p_date_order: dateOrder, p_archive_only: true }).abortSignal(request.signal)
      : await serviceClient.rpc("crm_clients_page_v2", { ...pageArgs, p_date_order: dateOrder }).abortSignal(request.signal);
    let archivePage;
    if (archiveOnly && result.error?.code === "PGRST202") {
      // v2 applies the same per-user ACL. Keep only the requested page in memory
      // while computing the archive facets until v3 is installed.
      console.warn("[clients] Не применена supabase-crm-client-archive.sql");
      const counts: Record<string, number> = Object.create(null);
      const filtered: Record<string, number> = Object.create(null);
      const rows: Record<string, unknown>[] = [];
      let totalAll = 0;
      let found = 0;
      for (let start = 0; ; start += 500) {
        const batch = await serviceClient.rpc("crm_clients_page_v2", {
          ...pageArgs, p_active_only: false, p_exclude_status: null,
          p_completed: null, p_no_status: false, p_date_order: dateOrder,
          p_offset: start, p_limit: 500,
        });
        if (batch.error || !Array.isArray(batch.data?.rows)) {
          return NextResponse.json({ error: "Не удалось загрузить архив клиентов" }, { status: 500 });
        }
        for (const row of batch.data.rows) {
          if (!row.archived_at) continue;
          const status = activeClientStatus(row.completed ?? "");
          counts[status] = (counts[status] ?? 0) + 1;
          totalAll++;
          if (pageArgs.p_no_status ? !!status : pageArgs.p_completed && pageArgs.p_completed !== status) continue;
          filtered[status] = (filtered[status] ?? 0) + 1;
          if (found >= offset && rows.length < limit) rows.push(row);
          found++;
        }
        if (batch.data.rows.length < 500 || start + 500 >= batch.data.totalAll) break;
      }
      archivePage = { rows, totalAll, total: found, byType: counts, byStatus: filtered, byStatusAll: counts };
    }
    const { data, error } = archivePage ? { data: archivePage, error: null } : result.error?.code === "PGRST202" && dateOrder === "created"
      ? await serviceClient.rpc("crm_clients_page", pageArgs)
      : result;
    if (error) return NextResponse.json({ error: error.code === "PGRST202" ? "Для сортировки по дате примените supabase-crm-client-preferences.sql" : error.message }, { status: 500 });
    // «Следующее действие» — ближайшая открытая задача каждого клиента страницы
    const rows = (data?.rows || []) as Array<Record<string, unknown> & { id?: number; broker?: string; phone?: string }>;
    const page = {
      rows,
      // RPC total counts the entire category. byStatus uses the same filters as rows.
      total: data?.byStatus ? Object.values(data.byStatus).reduce<number>((sum, count) => sum + Number(count), 0) : data?.total || 0,
      // null, пока в БД старая версия RPC, — фронт откатится на total/byType
      totalAll: data?.totalAll ?? null,
      byType: data?.byType || {},
      byStatus: data?.byStatus || {},
      byStatusAll: data?.byStatusAll ?? null,
    };
    const ids = rows.map(r => Number(r.id)).filter(Boolean);
    if (request.headers.get("accept") === "application/x-ndjson" && ids.length) {
      // Send rows first. Task titles remain subject to the signed-in user's RLS.
      const encoder = new TextEncoder();
      const body = new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(encoder.encode(JSON.stringify(page) + "\n"));
          const actions = await fetchNextActions(gate.supabase, table, ids, request.signal);
          controller.enqueue(encoder.encode(JSON.stringify(Object.fromEntries(actions)) + "\n"));
          controller.close();
        },
      });
      return new Response(body, { headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "private, no-store", Vary: "Accept",
      } });
    }
    const nextActions = await fetchNextActions(gate.supabase, table, ids);
    for (const row of rows) row.next_action = nextActions.get(Number(row.id)) ?? null;
    return NextResponse.json(page, { headers: { "Cache-Control": "private, no-store", Vary: "Accept" } });

  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 400 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ category: string }> }
) {
  try {
    const { category } = await params;
    const { supabase, table } = await getTable(category);
    const gate = await requireUser();
    if (gate.denied) return gate.denied;
    const body = await request.json();
    assertAttachmentLinks(gate.user.id, [body.documents, body.contract_file]);
    const budgetError = clientBudgetError(body.amount_min, body.amount);
    if (budgetError) return NextResponse.json({ error: budgetError }, { status: 400 });
    const status = newClientStatusFields(body);
    if ("error" in status) return NextResponse.json({ error: status.error }, { status: 400 });

    if (body.payment_method || body.pet_details) {
      const { error } = await serviceClient.from(table).select("payment_method,pet_details").limit(0);
      if (error) return NextResponse.json({ error: "Не удалось сохранить новые поля. Примените supabase-crm-client-preferences.sql" }, { status: 503 });
    }
    const insertRow: Record<string, unknown> = {
      creator_id: gate.user.id,
      type: body.type || "",
      area: body.area || "",
      area_min: body.area_min ?? null,
      area_max: body.area_max ?? null,
      address: body.address || "",
      jk: body.jk || "",
      contract: contractForWrite(body.contract || "", body.contractAuto),
      source: body.source || "",
      contract_comment: body.contract_comment || "",
      move_in_date: body.move_in_date || "",
      pets: body.pets || "",
      pet_details: body.pet_details || "",
      payment_method: body.payment_method || "",
      contract_status: normalizeContractStatus(body.contract_status),
      contract_date: body.contract_date || "",
      contract_valid_until: body.contract_valid_until || "",
      contract_file: body.contract_file || "",
      date: body.date || todayRuAlmaty(),
      name: body.name || "",
      rooms: body.rooms || "",
      district: body.district || "",
      amount: body.amount || 0,
      amount_min: body.amount_min ?? null,
      furniture: body.furniture || "",
      rental_period: body.rental_period || "",
      phone: body.phone || "",
      ...(typeof body.city === "string" && body.city.trim() ? { city: body.city.trim().slice(0, 150) } : {}),
      who_lives: body.who_lives || "",
      people_count: body.people_count || 1,
      notes: body.notes || "",
      ...status.fields,
      broker: body.broker || "",
      documents: body.documents || "[]",
      preferences: body.preferences || "",
      client_category: body.client_category || "",
      tags: body.tags || "[]",
      premise_type: body.premise_type || "",
      finishing: body.finishing || "",
      contract_type: body.contract_type || "",
      contract_kind: body.contract_kind || "",
    };
    const role = await crmRole(gate.user.id);
    if (!role) return NextResponse.json({ error: "Нет активного профиля" }, { status: 403 });
    if (role !== "admin" && activeClientStatus(String(body.completed ?? "").trim()) === DEAL_DONE_STATUS) {
      return NextResponse.json({ error: "Завершить сделку может только администратор" }, { status: 403 });
    }
    if (role !== "admin" || body.broker_id != null) {
      const assignment = await resolveClientBroker(body.broker_id, gate.user.id, role === "admin");
      if (!assignment) return NextResponse.json({ error: "Выберите действующего брокера" }, { status: 400 });
      Object.assign(insertRow, assignment);
    } else if (typeof body.broker === "string" && body.broker.trim()) {
      insertRow.broker_id = await brokerProfile(body.broker);
      if (!insertRow.broker_id) return NextResponse.json({ error: "Выберите брокера из списка" }, { status: 400 });
    }
    if (body.type === "Земля") {
      insertRow.area_unit = body.area_unit || "сот";
      insertRow.plot_type = body.plot_type || "";
      insertRow.purpose = body.purpose || "";
      insertRow.communications = body.communications || "";
      insertRow.access = body.access || "";
      insertRow.plot_shape = body.plot_shape || "";
      insertRow.relief = body.relief || "";
      insertRow.restrictions = body.restrictions || "";
    }
    // Запись через service-клиент: после RLS v2 у authenticated нет table-level
    // SELECT на clients_* (колонка phone закрыта вовсе), а insert().select("*")
    // делает RETURNING * — вставка падала с "permission denied for table
    // clients_arenda". Доступ уже проверен через requireUser выше.
    const { data, error } = await insertWithColumnFallback(serviceClient, table, insertRow);
    if (error) return NextResponse.json({ error: error.message }, { status: error.code === "PT409" ? 409 : 500 });
    // Задача повторного контакта создаётся в транзакции записи клиента.
    const actorPromise = getActorUserId(supabase);
    const createdRow = data;
    after(async () => {
      const actorUserId = await actorPromise;
      await Promise.all([
        logActivity({
          client_table: table,
          client_id: createdRow.id,
          client_name: createdRow.name || "",
          action: "create",
          message: "Добавил клиента",
          changes: buildChanges({}, createdRow),
        }),
        notifyAll({
          key: "clients_create",
          message: "Новый клиент: «" + (createdRow.name || "") + "»",
          related_to: clientListLink(category, createdRow.type || body.type, createdRow.id),
          related_id: createdRow.id,
          actorUserId,
        }),
      ]);
    });
    return NextResponse.json(data, { status: 201 });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 400 });
  }
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ category: string }> }
) {
  const gate = await requireAdmin();
  if (gate.denied) return gate.denied;
  const { category } = await params;
  if (!Object.hasOwn(TABLE_MAP, category)) return NextResponse.json({ error: "Неизвестная категория" }, { status: 400 });
  const table = TABLE_MAP[category];
  const body = await request.json().catch(() => null);
  if (body?.action !== "restore" || !Array.isArray(body.ids) || !body.ids.length || body.ids.length > 500 ||
      !body.ids.every((id: number) => Number.isSafeInteger(id) && id > 0) ||
      typeof body.archivedAt !== "string" || !Number.isFinite(Date.parse(body.archivedAt))) {
    return NextResponse.json({ error: "Некорректный запрос восстановления" }, { status: 400 });
  }
  // Отмена не должна затронуть повторное архивирование другим сотрудником.
  const { data, error } = await serviceClient.from(table).update({ archived_at: null })
    .eq("archived_at", body.archivedAt).in("id", body.ids).select("id,name");
  if (error) return NextResponse.json({ error: "Не удалось восстановить клиентов" }, { status: 500 });
  const restored = data ?? [];
  if (restored.length) {
    after(async () => {
      await logActivity(restored.map(row => ({
        client_table: table, client_id: row.id, client_name: row.name || "",
        action: "update", message: "Вернул клиента из архива",
      })));
    });
  }
  return NextResponse.json({ restored: restored.length });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ category: string }> }
) {
  try {
    const { category } = await params;
    const { supabase, table } = await getTable(category);
    // ТЗ: удаление клиентов — только администратор
    const gate = await requireAdmin();
    if (gate.denied) return gate.denied;
    const body = await request.json().catch(() => ({}));
    const ids = Array.isArray(body.ids) ? (body.ids as unknown[]).map(Number).filter((n: number) => Number.isFinite(n) && n > 0) : [];
    if (ids.length === 0) return NextResponse.json({ error: "Нет выбранных клиентов" }, { status: 400 });

    if (ids.length > 500) return NextResponse.json({ error: "За один раз можно архивировать до 500 клиентов" }, { status: 400 });
    const archivedAt = new Date().toISOString();
    const [delRes, actorUserId] = await Promise.all([
      serviceClient.from(table).update({ archived_at: archivedAt }).is("archived_at", null).in("id", ids).select("id, name"),
      getActorUserId(supabase),
    ]);
    if (delRes.error) return NextResponse.json({ error: delRes.error.message }, { status: 500 });
    const archived = delRes.data ?? [];
    if (!archived.length) return NextResponse.json({ success: true, archived: 0 });
    after(async () => {
      await Promise.all([
        logActivity(archived.map(row => ({
          client_table: table,
          client_id: row.id,
          client_name: row.name || "",
          action: "update",
          message: "Архивировал клиента",
        }))),
        notifyAll({
          key: "clients_delete",
          message: archived.length === 1 && archived[0].name
            ? "Клиент в архиве: «" + archived[0].name + "»"
            : `Клиентов в архиве: ${archived.length}`,
          related_to: clientListLink(category, undefined),
          actorUserId,
        }),
      ]);
    });
    return NextResponse.json({ success: true, archived: archived.length, archivedAt, ids: archived.map(row => row.id) });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 400 });
  }
}
