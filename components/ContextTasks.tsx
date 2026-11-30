"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import AssignTaskModal from "@/components/AssignTaskModal";
import { dueDateLabel, dueTime } from "@/lib/almaty";
import { taskListLink } from "@/lib/notify-links";
import { useProfile, profileName } from "@/lib/profile-context";
import type { TaskContext } from "@/lib/task-context";
import { isInactiveTask } from "@/lib/task-status";

type ContextTask = { id: number; title: string; due_date: string; status: string; assignee_ids: number[] };

export default function ContextTasks({ context, name, canAssign = true }: {
  context: TaskContext; name: string; canAssign?: boolean;
}) {
  const { allProfiles } = useProfile();
  const [assign, setAssign] = useState(false);
  const [tasks, setTasks] = useState<ContextTask[]>();
  const [error, setError] = useState("");
  const query = new URLSearchParams({ entity_table: context.table, entity_id: context.id }).toString();

  useEffect(() => {
    let controller = new AbortController();
    const refresh = () => {
      controller.abort();
      controller = new AbortController();
      const { signal } = controller;
      fetch("/api/tasks?" + query, { signal })
        .then(async res => {
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || "Не удалось загрузить задачи");
          if (!signal.aborted) { setTasks(data); setError(""); }
        })
        .catch(e => { if (!signal.aborted) setError(e instanceof Error ? e.message : "Не удалось загрузить задачи"); });
    };
    refresh();
    window.addEventListener("crm-task-created", refresh);
    return () => { controller.abort(); window.removeEventListener("crm-task-created", refresh); };
  }, [query]);

  return (
    <section className="space-y-2 border rounded-xl p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">Задачи</h3>
        {canAssign && <Button type="button" size="sm" variant="outline" onClick={() => setAssign(true)}>Назначить задачу</Button>}
      </div>
      {error ? <p role="alert" className="text-sm text-red-600">{error}</p>
        : !tasks ? <p className="text-sm text-gray-500">Загрузка…</p>
        : !tasks.length ? <p className="text-sm text-gray-500">Задач пока нет</p>
        : <>
          <ul className="space-y-1">
            {[...tasks].sort((a, b) => Number(isInactiveTask(a.status)) - Number(isInactiveTask(b.status))).slice(0, 8).map(task => {
              const assignees = task.assignee_ids.map(id => allProfiles.find(p => p.id === id)).map(profileName).filter(Boolean);
              return (
                <li key={task.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg bg-gray-50 px-2 py-1.5 text-sm">
                  <a href={taskListLink(task.id) + "&" + query} className="text-blue-700 hover:underline">{task.title}</a>
                  <span className="text-xs text-gray-600">{[task.status, [dueDateLabel(task.due_date), dueTime(task.due_date)].filter(Boolean).join(" "), ...assignees].filter(Boolean).join(" · ")}</span>
                </li>
              );
            })}
          </ul>
          <a href={"/tasks?" + query} className="text-xs text-blue-700 hover:underline">Все задачи карточки</a>
        </>}
      {assign && <AssignTaskModal context={context} clientName={name} onClose={() => setAssign(false)} />}
    </section>
  );
}
