import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { logActivity, buildChanges, buildUpdateMessage, TASK_LABELS } from "@/lib/activity";
import { requireUser } from "@/lib/route-auth";
import { taskContextOf } from "@/lib/task-context";
import { serviceClient } from "@/lib/supabase/service";
import { isTaskStatus } from "@/lib/task-status";

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const supabase = await createClient();
  const { id } = await params;
  const { data, error } = await supabase.from("tasks").select("*").eq("id", id).single();
  if (error) return NextResponse.json({ error: error.message }, { status: 404 });
  return NextResponse.json(data);
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const supabase = await createClient();
  const { id } = await params;
  const body = await request.json();
  if (body.status !== undefined && !isTaskStatus(body.status)) {
    return NextResponse.json({ error: "Выберите статус задачи" }, { status: 400 });
  }

  const { data: existing } = await supabase.from("tasks").select("*").eq("id", id).single();
  if (!existing) return NextResponse.json({ error: "Задача не найдена или недоступна" }, { status: 404 });
  // Исполнители отдельно (без FK-embed: работает на любой схеме)
  const { data: existingLinks } = await supabase
    .from("task_assignees")
    .select("assignee_id")
    .eq("task_id", id);

  const existingAssignees = Array.isArray(existingLinks)
    ? (existingLinks as Array<{ assignee_id: number }>).map(a => a.assignee_id)
    : [];

  const newStatus = body.status ?? existing?.status;
  const completedAt =
    newStatus === "Завершено"
      ? existing?.status === "Завершено"
        ? existing.completed_at
        : new Date().toISOString()
      : null;

  const { data, error } = await supabase.from("tasks").update({
    title: body.title ?? existing?.title,
    client: body.client ?? existing?.client,
    description: body.description ?? existing?.description,
    created_date: body.created_date ?? existing?.created_date,
    due_date: (body.dueDate || body.due_date) ?? existing?.due_date,
    priority: body.priority ?? existing?.priority,
    status: newStatus,
    completed_at: completedAt,
  }).eq("id", id).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  let newAssignees = existingAssignees;
  if (body.assignee_ids !== undefined) {
    newAssignees = Array.isArray(body.assignee_ids)
      ? [...new Set((body.assignee_ids as unknown[]).map(a => Number(a)).filter((n): n is number => Boolean(n)))]
      : [];
    await serviceClient.from("task_assignees").delete().eq("task_id", id);
    if (newAssignees.length) {
      const { error: linkError } = await serviceClient.from("task_assignees").insert(
        newAssignees.map(aid => ({ task_id: Number(id), assignee_id: aid }))
      );
      if (linkError) console.error("Ошибка назначения исполнителей:", linkError.message);
    }
  }

  const newlyAdded = newAssignees.filter(aid => !existingAssignees.includes(aid));
  for (const aid of newlyAdded) {
    void (async () => {
      const { error: notifyError } = await serviceClient.from("notifications").insert({
        profile_id: aid,
        message: "Вам назначена задача: «" + (data.title || "") + "»",
        type: "task",
        related_to: "/tasks",
        related_id: Number(id),
      });
      if (notifyError) console.error("Ошибка уведомления о задаче:", notifyError.message);
    })();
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
  if (!existing || existing.status === "Завершено") return NextResponse.json({ error: "Нельзя удалить недоступную или выполненную задачу" }, { status: 403 });
  const { error } = await serviceClient.from("tasks").delete().eq("id", id).neq("status", "Завершено");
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
