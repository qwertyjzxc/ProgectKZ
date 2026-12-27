"use client";
import { almatyDateTimeInput } from "@/lib/almaty";
import { useClearListState, useListState } from "@/lib/list-memory";
import DatePicker from "@/components/DatePicker";
import { Select, SelectOption } from "@/components/ui/select";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { X, Save, ChevronDown } from "lucide-react";
import AssigneePicker from "@/components/AssigneePicker";
import { useEscapeKey } from "@/lib/use-escape";
import DealCatalogLookup, { type DealCatalogHit } from "@/components/DealCatalogLookup";
import { parseTaskContext } from "@/lib/task-context";

export interface NewTaskData {
  title: string;
  client: string;
  description: string;
  created_date: string;
  due_date: string;
  priority: string;
  assignee_ids: number[];
  entity_table?: string;
  entity_id?: string;
}


export default function AddTaskModal({ onClose, onAdd }: { onClose: () => void; onAdd: (t: NewTaskData) => Promise<void> }) {
  const [saving, setSaving] = useState(false);
  const clearDraft = useClearListState("draft.task.");
  const dismiss = () => { if (!saving) onClose(); };
  useEscapeKey(dismiss);
  const [title, setTitle] = useListState("draft.task.title", "");
  const [error, setError] = useState("");
  const [linked, setLinked] = useListState<DealCatalogHit | null>("draft.task.linked", null);
  const [description, setDescription] = useListState("draft.task.description", "");
  const [createdDate, setCreatedDate] = useListState("draft.task.createdDate", almatyDateTimeInput());
  const [dueDate, setDueDate] = useListState("draft.task.dueDate", "");
  const [priority, setPriority] = useListState("draft.task.priority", "Средний");
  const [assigneeIds, setAssigneeIds] = useListState<number[]>("draft.task.assigneeIds", []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const context = linked && parseTaskContext(linked.ref.table, linked.ref.id);
    if (!title.trim() || !context || !linked) { setError("Заполните " + [!title.trim() && "название задачи", (!context || !linked) && "связанную карточку"].filter(Boolean).join(" и ")); return; }
    setSaving(true);
    setError("");
    try {
      await onAdd({
        title,
        client: linked.title,
        entity_table: context.table,
        entity_id: context.id,
        description,
        created_date: createdDate,
        due_date: dueDate,
        priority,
        assignee_ids: assigneeIds,
      });
      clearDraft();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка сохранения");
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/50" onMouseDown={(e) => { if (e.target === e.currentTarget) dismiss(); }}>
      <div className="bg-card sm:rounded-2xl shadow-xl w-full max-w-3xl max-h-[100dvh] sm:max-h-[92dvh] overflow-auto border" onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between p-4 border-b bg-card">
          <h2 className="text-lg font-semibold tracking-tight">Новая задача</h2>
          <Button variant="ghost" size="icon" aria-label="Закрыть окно" onClick={dismiss}><X className="w-4 h-4" /></Button>
        </div>
        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-gray-50/50 p-4 sm:p-5">
          <div className="sm:col-span-2">
            <label className="text-xs text-gray-500 mb-1 block">Название задачи *</label>
            <Input value={title} onChange={e => setTitle(e.target.value)} placeholder="Например: показать объект" aria-required="true" className="text-sm" />
          </div>
          <div className="sm:col-span-2">
            <label className="text-xs text-gray-500 mb-1 block">Описание</label>
            <textarea value={description} onChange={e => setDescription(e.target.value)} placeholder="Дополнительные детали задачи..." rows={3} className="w-full rounded-lg border px-3 py-2 text-sm resize-y outline-none transition-colors focus:border-blue-400 focus:ring-2 focus:ring-blue-500" />
          </div>
          <div className="sm:col-span-2">
            <label className="text-xs text-gray-500 mb-1 block">Связанная карточка *</label>
            {linked ? <div className="flex items-center justify-between gap-2 text-sm">
              <span>{linked.kind} · {linked.title}</span>
              <Button type="button" size="sm" variant="ghost" onClick={() => setLinked(null)}>Изменить</Button>
            </div> : <DealCatalogLookup contexts onSelect={setLinked} />}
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
          <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Срочность</label>
              <div className="relative">
                <Select aria-label="Срочность" value={priority} onChange={setPriority}>
                  <SelectOption>Высокий</SelectOption><SelectOption>Средний</SelectOption><SelectOption>Низкий</SelectOption>
                </Select>
                <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
              </div>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Ответственные</label>
              <AssigneePicker value={assigneeIds} onChange={setAssigneeIds} />
            </div>
          </div>
          <div className="sticky bottom-0 z-10 -mx-4 -mb-4 sm:-mx-5 sm:-mb-5 sm:col-span-2 flex flex-wrap justify-end gap-2 border-t bg-card p-4 sm:px-5">
            {error && <p role="alert" className="w-full rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
            <Button variant="outline" type="button" onClick={() => { if (!saving) { clearDraft(); onClose(); } }} size="sm">Сбросить и закрыть</Button>
            <Button type="submit" disabled={saving} variant="blue"><Save className="w-3.5 h-3.5 mr-1" />Добавить</Button>
          </div>
        </form>
      </div>
    </div>
  );
}
