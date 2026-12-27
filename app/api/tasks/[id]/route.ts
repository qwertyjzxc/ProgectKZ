import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { logActivity, buildChanges, buildUpdateMessage, TASK_LABELS } from "@/lib/activity";
import { requireUser } from "@/lib/route-auth";
import { taskContextOf } from "@/lib/task-context";
import { serviceClient } from "@/lib/supabase/service";
import { isTaskStatus } from "@/lib/task-status";

import { parseAssignees, readAssignees } from "../assignees";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const supabase = await createClient();
  const { id } = await params;
  const { data, error } = await supabase.from("tasks").select("*").eq("id", id).single();
  if (error) return NextResponse.json({ error: error.message }, { status: 404 });
  const links = await readAssignees(supabase, [data.id]);
  if (!links) return NextResponse.json({ error: "Не удалось загрузить исполнителей" }, { status: 500 });
  return NextResponse.json({ ...data, assignee_ids: links.get(data.id) ?? [] });
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const { id } = await params;
  if (!/^\d+$/.test(id) || !Number.isSafeInteger(Number(id)) || Number(id) < 1) {
    return NextResponse.json({ error: "Неверный номер задачи" }, { status: 400 });
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Неверные данные задачи" }, { status: 400 });
  }
  if (body.status !== undefined && !isTaskStatus(body.status)) {
    return NextResponse.json({ error: "Выберите статус задачи" }, { status: 400 });
  }
  if (body.title !== undefined && (typeof body.title !== "string" || !body.title.trim())) {
    return NextResponse.json({ error: "Введите название задачи" }, { status: 400 });
  }
  const assignees = parseAssignees(body.assignee_ids);
  const expected = parseAssignees(body.expected_assignee_ids);
  if ((body.assignee_ids !== undefined && !assignees) || (body.expected_assignee_ids !== undefined && !expected)) {
    return NextResponse.json({ error: "Некорректный список исполнителей" }, { status: 400 });
  }
  const { data: result, error } = await serviceClient.rpc("crm_update_task", {
    p_user: gate.user.id, p_id: Number(id), p_assignees: assignees, p_expected: expected,
    p_patch: {
      title: body.title?.trim(), client: body.client, description: body.description,
      created_date: body.created_date, due_date: body.dueDate ?? body.due_date,
      priority: body.priority, status: body.status,
    },
  });
  if (error) {
    const status = error.code === "P0002" ? 404 : error.code === "PT409" ? 409 : error.code === "P0001" ? 400 : 500;
    if (status === 500) console.error("[tasks] Ошибка изменения задачи", error.code);
    const message = error.code === "PGRST202" ? "Выполните миграцию supabase-task-integrity.sql"
      : status === 500 ? "Не удалось сохранить задачу" : error.message;
    return NextResponse.json({ error: message }, { status });
  }
  const { original: existing, saved: data } = result;
  const existingAssignees: number[] = result.old_ids;
  const newAssignees: number[] = result.new_ids;
  const newlyAdded = newAssignees.filter(aid => !existingAssignees.includes(aid));
  if (newlyAdded.length) {
    after(async () => {
      const { error: notifyError } = await serviceClient.from("notifications").insert(newlyAdded.map(aid => ({
        profile_id: aid,
        message: "Вам назначена задача: «" + (data.title || "") + "»",
        type: "task",
        related_to: "/tasks",
        related_id: Number(id),
      })));
      if (notifyError) console.error("Ошибка уведомления о задаче:", notifyError.message);
    });
  }

  const oldRow = { ...existing, assignee_ids: existingAssignees };
  const newRow = { ...data, assignee_ids: newAssignees };
  const changes = buildChanges(oldRow, newRow, TASK_LABELS);
  const completed = existing?.status !== "Завершено" && data.status === "Завершено";
  const context = taskContextOf(data);
  if (changes.length > 0) {
    after(async () => {
      await logActivity({
        client_table: "tasks",
        client_id: data.id,
        client_name: data.title || existing?.title || "",
        action: "update",
        message: buildUpdateMessage(changes),
        changes,
      });
      if (completed && context) {
        await logActivity({
          client_table: context.table,
          client_id: context.id,
          client_name: data.client || "",
          action: "task",
          message: "Выполнена задача «" + (data.title || "") + "»",
        });
      }
    });
  }

  return NextResponse.json({ ...data, assignee_ids: newAssignees });
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const supabase = await createClient();
  const { id } = await params;
  const { data: existing } = await supabase.from("tasks").select("*").eq("id", id).maybeSingle();
  if (!existing) return NextResponse.json({ error: "Нельзя удалить недоступную задачу" }, { status: 403 });
  const { error } = await serviceClient.from("tasks").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (existing) {
    const row = existing;
    after(async () => {
      await serviceClient.from("task_assignees").delete().eq("task_id", id);
      await logActivity({
        client_table: "tasks",
        client_id: row.id,
        client_name: row.title || "",
        action: "delete",
        message: "Удалил задачу",
        changes: buildChanges(row, {}, TASK_LABELS),
      });
    });
  }
  return NextResponse.json({ success: true });
}
