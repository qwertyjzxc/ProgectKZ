"use client";
import { useState, useEffect } from "react";
import { X, Loader2, AlertCircle, Clock, CheckSquare } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useEscapeKey } from "@/lib/use-escape";
import { LinkedRecordLink } from "@/components/LinkedCardNavigation";
import { taskContextHref } from "@/lib/linked-card";
import { taskContextOf, taskContextLabel, type TaskReference } from "@/lib/task-context";
import { dueDateLabel, dueTime } from "@/lib/almaty";
import { useProfile, profileName } from "@/lib/profile-context";

interface Task extends TaskReference {
  id: number;
  title: string;
  client: string;
  description: string;
  due_date: string;
  priority: string;
  status: string;
  assignee_ids?: number[];
}

export default function TaskModal({ taskId, onClose }: { taskId: number; onClose: () => void }) {
  useEscapeKey(onClose);
  const [task, setTask] = useState<Task | null>(null);
  const [loading, setLoading] = useState(true);
  const { allProfiles } = useProfile();
  const context = task ? taskContextOf(task) : null;
  const assignees = (task?.assignee_ids || []).map(id => profileName(allProfiles.find(profile => profile.id === id))).filter(Boolean);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/tasks?id=" + taskId, { signal: controller.signal })
      .then(r => r.ok ? r.json() : null)
      .then(d => { if (!controller.signal.aborted) { setTask(Array.isArray(d) ? d[0] ?? null : d); setLoading(false); } })
      .catch(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [taskId]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-0 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Задача" className="bg-card rounded-xl sm:rounded-2xl shadow-xl w-full max-w-xl max-h-[100dvh] border sm:max-h-[92dvh] overflow-y-auto" onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between p-4 border-b bg-card">
          <h3 className="font-semibold text-gray-900">Задача</h3>
          <Button variant="ghost" size="icon" onClick={onClose}><X className="w-4 h-4"/></Button>
        </div>
        <div className="p-4">
          {loading ? (
            <div className="py-8 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-gray-400"/></div>
          ) : task ? (
            <div className="space-y-3">
              <h2 className="text-lg font-semibold text-gray-900">{task.title}</h2>
              {task.description?.trim() && <div className="rounded-lg border p-3"><p className="mb-1 text-xs text-gray-500">Описание</p><p className="whitespace-pre-wrap break-words text-sm text-gray-800">{task.description}</p></div>}
              {context ? <LinkedRecordLink className="block rounded-lg border px-3 py-2 text-sm text-blue-700 hover:bg-gray-50" href={taskContextHref(context)}>{taskContextLabel(context)} · {task.client || "Открыть карточку"}</LinkedRecordLink> : task.client && <p className="text-sm text-gray-500">{task.client}</p>}
              {assignees.length > 0 && <p className="text-sm text-gray-600">Ответственные · {assignees.join(", ")}</p>}
              <div className="flex flex-wrap gap-2">
                <span className={`text-xs px-2 py-1 rounded-full ${task.priority === "Высокий" ? "bg-red-100 text-red-700" : task.priority === "Средний" ? "bg-yellow-100 text-yellow-700" : "bg-blue-100 text-blue-700"}`}>
                  <AlertCircle className="w-3 h-3 inline mr-1"/>{task.priority}
                </span>
                <span className={`text-xs px-2 py-1 rounded-full ${task.status === "Завершено" ? "bg-blue-50 text-blue-600" : "bg-green-100 text-green-700"}`}>
                  {task.status === "Завершено" ? <CheckSquare className="w-3 h-3 inline mr-1"/> : <Clock className="w-3 h-3 inline mr-1"/>}{task.status}
                </span>
              </div>
              {task.due_date && <p className="text-xs text-gray-400">Срок: {[dueDateLabel(task.due_date, true), dueTime(task.due_date)].filter(Boolean).join(" ")}</p>}
            </div>
          ) : (
            <p className="text-gray-400 text-center py-8">Задача не найдена</p>
          )}
        </div>
        <div className="border-t p-3 flex justify-end">
          <Button variant="outline" size="sm" onClick={onClose}>Закрыть</Button>
        </div>
      </div>
    </div>
  );
}
