"use client";
import { TASK_STATUSES } from "@/lib/task-status";

import DatePicker from "@/components/DatePicker";
import { Select, SelectOption } from "@/components/ui/select";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { X } from "lucide-react";
import { useEscapeKey } from "@/lib/use-escape";
import AssigneePicker from "@/components/AssigneePicker";

import { LinkedRecordLink } from "@/components/LinkedCardNavigation";
import { taskContextHref } from "@/lib/linked-card";
import { taskContextOf, taskContextLabel, type TaskReference } from "@/lib/task-context";

export interface EditableTask extends TaskReference {
  id: number;
  title: string;
  client: string;
  description: string;
  created_date: string;
  due_date: string;
  priority: string;
  status: string;
  assignee_ids: number[];
}

function toDateTimeLocal(s: string): string {
  const ru = (s || "").match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:[, ]+(\d{1,2}):(\d{2}))?/);
  if (ru) return ru[3] + "-" + ru[2].padStart(2, "0") + "-" + ru[1].padStart(2, "0") + "T" + (ru[4] || "00").padStart(2, "0") + ":" + (ru[5] || "00");
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s || "")) return s;
  return "";
}

export default function EditTaskModal({ task, onClose, onSave }: { task: EditableTask; onClose: () => void; onSave: (t: EditableTask) => void }) {
  useEscapeKey(onClose);
  const [title, setTitle] = useState(task.title);
  const context = taskContextOf(task);
  const [client, setClient] = useState(task.client);
  const [description, setDescription] = useState(task.description);
  const [createdDate, setCreatedDate] = useState(toDateTimeLocal(task.created_date));
  const [dueDate, setDueDate] = useState(toDateTimeLocal(task.due_date));
  const [priority, setPriority] = useState(task.priority);
  const [status, setStatus] = useState(task.status);
  const [assigneeIds, setAssigneeIds] = useState<number[]>(task.assignee_ids || []);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({ id: task.id, title, client, description, created_date: createdDate, due_date: dueDate, priority, status, assignee_ids: assigneeIds });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/50" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-card rounded-xl sm:rounded-2xl shadow-xl w-full max-w-3xl max-h-[100dvh] sm:max-h-[92dvh] overflow-y-auto border" onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between p-4 border-b bg-card"><h2 className="text-lg font-semibold tracking-tight">Редактировать задачу</h2><Button variant="ghost" size="icon" aria-label="Закрыть окно" onClick={onClose}><X className="w-4 h-4" /></Button></div>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-gray-50/50 p-4 sm:p-5">
          <div>
            <label className="text-xs text-gray-500 mb-1 block">Название задачи</label>
            <Input value={title} onChange={e => setTitle(e.target.value)} required className="text-sm" />
          </div>
          <div>
            <label className="text-xs text-gray-500 mb-1 block">Клиент</label>
            <Input value={client} onChange={e => setClient(e.target.value)} className="text-sm" />
            {context && <LinkedRecordLink className="mt-1 inline-block text-xs text-blue-700 hover:underline" href={taskContextHref(context)}>Открыть связанную карточку · {taskContextLabel(context)}</LinkedRecordLink>}
          </div>
          <div className="sm:col-span-2">
            <label className="text-xs text-gray-500 mb-1 block">Описание</label>
            <textarea value={description} onChange={e => setDescription(e.target.value)} rows={3} className="w-full rounded-lg border px-3 py-2 text-sm resize-y outline-none transition-colors focus:border-blue-400 focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Дата обращения</label>
              <DatePicker aria-label="Дата создания задачи" withTime value={createdDate} onChange={setCreatedDate} />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Выполнить до</label>
              <DatePicker aria-label="Срок выполнения" withTime value={dueDate} onChange={setDueDate} />
            </div>
          </div>
          <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Срочность</label>
              <Select aria-label="Срочность" value={priority} onChange={setPriority}>
                <SelectOption>Высокий</SelectOption><SelectOption>Средний</SelectOption><SelectOption>Низкий</SelectOption>
              </Select>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Статус</label>
              <Select aria-label="Статус" value={status} onChange={setStatus}>
                {TASK_STATUSES.map(value => <SelectOption key={value}>{value}</SelectOption>)}
              </Select>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Ответственные</label>
              <AssigneePicker value={assigneeIds} onChange={setAssigneeIds} />
            </div>
          </div>
          <div className="sticky bottom-0 z-10 -mx-4 -mb-4 sm:-mx-5 sm:-mb-5 sm:col-span-2 flex flex-wrap justify-end gap-2 border-t bg-card p-4 sm:px-5">
            <Button variant="outline" type="button" onClick={onClose} size="sm">Отмена</Button>
            <Button type="submit" variant="blue">Сохранить</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
