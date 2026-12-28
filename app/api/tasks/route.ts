import { NextRequest, NextResponse } from "next/server";
import { almatyDateTimeInput } from "@/lib/almaty";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { logActivity, buildChanges, TASK_LABELS } from "@/lib/activity";
import { requireUser } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";
import { parseTaskContext, taskContextLabel } from "@/lib/task-context";
import { canAccessRecord, crmRole } from "@/lib/crm-access";
import { resolveKrishaReference } from "@/lib/krisha-reference";
import { propertyDisplayTitle } from "@/lib/property-title";
import { isTaskStatus } from "@/lib/task-status";
import { parseAssignees, readAssignees } from "./assignees";

export async function GET(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const { supabase } = gate;

  // Защита от выгрузки всей таблицы целиком при росте данных
  const limit = Math.min(1000, Math.max(1, parseInt(request.nextUrl.searchParams.get("limit") || "1000", 10) || 1000));
  const table = request.nextUrl.searchParams.get("entity_table");
  const id = request.nextUrl.searchParams.get("entity_id");
  const taskId = request.nextUrl.searchParams.get("id");
  if (taskId !== null && (!/^\d+$/.test(taskId) || !Number.isSafeInteger(Number(taskId)) || Number(taskId) < 1)) {
    return NextResponse.json({ error: "Некорректный номер задачи" }, { status: 400 });
  }
  const context = parseTaskContext(table, id);
  if ((table || id) && !context) return NextResponse.json({ error: "Некорректная связь задачи" }, { status: 400 });
  if (context && !await canAccessRecord(gate.supabase, context.table, context.id)) {
    return NextResponse.json({ error: "Нет доступа" }, { status: 403 });
  }
  const offset = Number(request.nextUrl.searchParams.get("offset") || 0);
  if (!Number.isSafeInteger(offset) || offset < 0) return NextResponse.json({ error: "Неверная страница" }, { status: 400 });
  const params = request.nextUrl.searchParams;
  if (params.get("page") === "1" && taskId === null) {
    const assignees = parseAssignees(params.getAll("assignee"));
    const matches = parseAssignees(params.getAll("match"));
    const mine = parseAssignees(params.getAll("mine"));
    const from = params.get("from");
    const to = params.get("to");
    const versions = request.headers.get("X-Task-Versions")?.split(",") ?? [];
    if (!assignees || !matches || !mine || mine.length > 1 || offset > 2147483647 ||
      versions.length > 80 || versions.some(value => !/^\d+:[a-f0-9]{32}$/.test(value)) ||
      [from, to].some(value => value && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(Date.parse(value))))) {
      return NextResponse.json({ error: "Некорректные фильтры задач" }, { status: 400 });
    }
    const { data, error } = await supabase.rpc("crm_tasks_page", {
      p_filters: {
        table: context?.table, id: context?.id, assignees, matches, mine: mine[0],
        q: params.get("q") || "", status: params.get("status") || "", priority: params.get("priority") || "",
        kind: params.get("kind") || "", due: params.get("due") || "",
        from: from ? from + "T00:00:00+05:00" : null,
        to: to ? new Date(Date.parse(to + "T00:00:00+05:00") + 86400000).toISOString() : null,
      },
      p_offset: offset,
      p_known: Object.fromEntries(versions.map(value => value.split(":"))),
    });
    if (error?.code === "PGRST202") {
      console.warn("[tasks] Не применена supabase-crm-task-page.sql");
      return NextResponse.json({ legacy: true });
    }
    if (error) {
      console.error("[tasks] Не удалось загрузить страницу", error.code);
      return NextResponse.json({ error: "Не удалось загрузить задачи" }, { status: 500 });
    }
    return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
  }
  let query = supabase.from("tasks").select("*", offset ? {} : { count: "exact" })
    .order("created_at", { ascending: false }).order("id").range(offset, offset + limit - 1);
  if (taskId !== null) query = query.eq("id", taskId);
  if (context) {
    query = context.table.startsWith("clients_")
      ? query.eq("client_table", context.table).eq("client_id", context.id)
      : query.eq("entity_table", context.table).eq("entity_id", context.id);
  }
  const { data, error, count } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  // Исполнителей докачиваем отдельно (без FK-embed: работает на любой схеме)
  const ids = (data || []).map(t => t.id as number);
  const assigneesByTask = await readAssignees(supabase, ids);
  if (!assigneesByTask) return NextResponse.json({ error: "Не удалось загрузить исполнителей" }, { status: 500 });
  const normalized = (data || []).map(t => ({
    ...t,
    assignee_ids: assigneesByTask.get(t.id as number) ?? [],
  }));
  return NextResponse.json(normalized, { headers: count == null ? undefined : { "X-Total-Count": String(count) } });
}

export async function POST(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const body = await request.json().catch(() => null);
  if (!await crmRole(gate.user.id)) return NextResponse.json({ error: "Нет активного профиля" }, { status: 403 });
  if (!body || typeof body.title !== "string" || !body.title.trim()) {
    return NextResponse.json({ error: "Введите название задачи" }, { status: 400 });
  }
  const status = body.status ?? "Новая";
  if (!isTaskStatus(status)) return NextResponse.json({ error: "Выберите статус задачи" }, { status: 400 });
  const assigneeIds = body.assignee_ids === undefined ? [] : parseAssignees(body.assignee_ids);
  if (!assigneeIds) return NextResponse.json({ error: "Некорректный список исполнителей" }, { status: 400 });
  const table = body.entity_table ?? body.client_table;
  const id = body.entity_id ?? body.client_id;
  const context = parseTaskContext(table, id);
  if (!context) return NextResponse.json({ error: "Выберите связанную карточку" }, { status: 400 });
  let contextName = body.client || "";
  if (context) {
    if (!await canAccessRecord(gate.supabase, context.table, context.id)) {
      return NextResponse.json({ error: "Нет доступа к карточке" }, { status: 403 });
    }
    const isObject = taskContextLabel(context) === "Объект";
    const column = isObject ? "property_type,address,complex_name,district,city,rooms,area,area_unit" : "name";
    const { data: rows, error: contextError } = context.table === "objects"
      ? await resolveKrishaReference(Number(context.id), body.krisha_listing)
        .then(({ object, error }) => ({ data: object ? [object] : [], error }))
      : await serviceClient.from(context.table).select(column).eq("id", context.id).limit(1);
    if (contextError) return NextResponse.json({ error: "Не удалось проверить связанную карточку" }, { status: 500 });
    if (!rows?.[0]) return NextResponse.json({ error: "Связанная карточка не найдена" }, { status: 404 });
    const row = rows[0] as unknown as Record<string, unknown>;
    contextName = isObject ? propertyDisplayTitle({ ...row, ...(context.table === "objects" ? { krisha_id: context.id } : {}) }) : String(row.name || body.client || taskContextLabel(context));
  }
  const taskRow: Record<string, unknown> = {
    title: body.title.trim(),
    client: contextName,
    description: body.description || "",
    created_date: body.created_date || almatyDateTimeInput(),
    due_date: body.due_date || "",
    priority: body.priority || "Средний",
    status,
    completed_at: status === "Завершено" ? new Date().toISOString() : null,
  };
  if (context) {
    if (context.table.startsWith("clients_")) {
      taskRow.client_id = Number(context.id);
      taskRow.client_table = context.table;
    } else {
      taskRow.entity_id = context.id;
      taskRow.entity_table = context.table;
    }
  }
  const { data, error } = await serviceClient.rpc("crm_create_task", { p_task: taskRow, p_assignees: assigneeIds, p_creator: gate.user.id });
  if (error) return NextResponse.json({ error: error.code === "PGRST202"
    ? "Выполните миграцию supabase-crm-upgrade.sql"
    : error.code === "P0001" ? error.message : "Не удалось создать задачу" }, { status: error.code === "P0001" ? 400 : 500 });

  after(async () => {
    if (assigneeIds.length) {
      const { error: notifyError } = await serviceClient.from("notifications").insert(assigneeIds.map(aid => ({
        profile_id: aid, message: "Вам назначена задача: «" + (data.title || "") + "»",
        type: "task", related_to: "/tasks", related_id: data.id,
      })));
      if (notifyError) console.error("Ошибка уведомления о задаче:", notifyError.message);
    }
    await logActivity({
      client_table: "tasks",
      client_id: data.id,
      client_name: data.title || "",
      action: "create",
      message: "Добавил задачу",
      changes: buildChanges({}, { ...data, assignee_ids: assigneeIds }, TASK_LABELS),
    });
    // Дубль в журнал клиента: «Создана задача … Выполнить до …» — так журнал
    // карточки показывает события задач в хронологии клиента (ТЗ §10)
    if (context) {
      const due = String(data.due_date || "");
      const dueLabel = due ? due.replace(/^(\d{4})-(\d{2})-(\d{2})T?(\d{2}:\d{2}).*$/, "$3.$2.$1, $4") : "";
      await logActivity({
        client_table: context.table,
        client_id: context.id,
        client_name: contextName,
        action: "task",
        message: "Создана задача «" + (data.title || "") + "»" + (dueLabel ? " · Выполнить до " + dueLabel : ""),
      });
    }
  });

  return NextResponse.json({ ...data, assignee_ids: assigneeIds }, { status: 201 });
}

export async function DELETE(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const supabase = await createClient();
  const body = await request.json().catch(() => ({}));
  const ids = Array.isArray(body.ids) ? (body.ids as unknown[]).map(Number).filter((n: number) => Number.isFinite(n) && n > 0) : [];
  if (ids.length === 0) return NextResponse.json({ error: "Нет выбранных задач" }, { status: 400 });
  const { data: existing } = await supabase.from("tasks").select("id,title").in("id", ids);
  if (existing?.length !== new Set(ids).size) return NextResponse.json({ error: "Нельзя удалить недоступные задачи" }, { status: 403 });
  const { error } = await serviceClient.from("tasks").delete().in("id", ids);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  // assignees висячих назначений чистятся следом, не задерживая ответ
  const goneIds = [...ids];
  after(async () => {
    await serviceClient.from("task_assignees").delete().in("task_id", goneIds);
    if (goneIds.length === 1 && existing?.[0]) {
      await logActivity({
        client_table: "tasks",
        client_id: existing[0].id,
        client_name: existing[0].title || "",
        action: "delete",
        message: "Удалил задачу",
      });
    } else {
      await logActivity({
        client_table: "tasks",
        client_id: 0,
        client_name: "",
        action: "delete",
        message: `Удалил ${goneIds.length} задач`,
      });
    }
  });
  return NextResponse.json({ success: true, deleted: ids.length });
}
