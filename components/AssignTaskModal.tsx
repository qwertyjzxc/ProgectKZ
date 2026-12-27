"use client";
import DatePicker from "@/components/DatePicker";
import { Select, SelectOption } from "@/components/ui/select";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { X, Save, CheckCircle2, ChevronDown } from "lucide-react";
import AssigneePicker from "@/components/AssigneePicker";
import { useEscapeKey } from "@/lib/use-escape";
import type { TaskContext } from "@/lib/task-context";

export default function AssignTaskModal({ clientName, clientId, clientTable, context, krishaListing, defaultTitle = "", defaultDescription = "", onClose, onCreated }: {
  clientName: string; clientId?: number; clientTable?: string; context?: TaskContext;
  krishaListing?: object;
  defaultTitle?: string; defaultDescription?: string; onClose: () => void;
  onCreated?: () => Promise<void>;
}) {
  useEscapeKey(onClose);
  const [title, setTitle] = useState(defaultTitle);
  const [description, setDescription] = useState(defaultDescription);
  const [due, setDue] = useState("");
  const [priority, setPriority] = useState("Средний");
  const [assigneeIds, setAssigneeIds] = useState<number[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    if (!title.trim()) { setError("Укажите название задачи"); return; }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/tasks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title,
          client: clientName,
          client_id: clientId,
          client_table: clientTable,
          entity_table: context?.table,
          entity_id: context?.id,
          krisha_listing: krishaListing,
          description,
          due_date: due,
          priority,
          assignee_ids: assigneeIds,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Ошибка создания задачи");
      setSaved(true);
      await onCreated?.();
      window.dispatchEvent(new Event("crm-task-created"));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка создания задачи");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-0 sm:p-4 bg-black/50" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-card rounded-xl sm:rounded-2xl shadow-xl w-full max-w-3xl max-h-[100dvh] sm:max-h-[92dvh] overflow-y-auto border" onClick={e => e.stopPropagation()}>
        <div className="sticky top-0 z-10 flex items-center justify-between p-4 border-b bg-card">
          <h2 className="text-lg font-semibold tracking-tight">Назначить задачу</h2>
          <Button variant="ghost" size="icon" aria-label="Закрыть окно" onClick={onClose}><X className="w-4 h-4" /></Button>
        </div>
        {saved ? (
          <div className="p-8 text-center">
            <CheckCircle2 className="w-12 h-12 text-green-500 mx-auto mb-3" />
            <p className="text-lg font-semibold text-gray-900">Задача создана</p>
            <p className="text-sm text-gray-500 mt-1">Задача по клиенту «{clientName}» добавлена</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {!onCreated && <Button variant="outline" onClick={() => { setTitle(defaultTitle); setDescription(defaultDescription); setDue(""); setPriority("Средний"); setAssigneeIds([]); setError(null); setSaved(false); }}>Добавить ещё</Button>}
              <Button variant="blue" onClick={onClose}>Готово</Button>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-gray-50/50 p-4 sm:p-5">
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Клиент</label>
              <Input value={clientName} readOnly className="text-sm bg-gray-50" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Название задачи *</label>
              <Input value={title} onChange={e => setTitle(e.target.value)} placeholder="Например: показать объект" aria-required="true" className="text-sm" />
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs text-gray-500 mb-1 block">Описание</label>
              <textarea value={description} onChange={e => setDescription(e.target.value)} placeholder="Дополнительные детали задачи..." rows={2} className="w-full rounded-lg border px-3 py-2 text-sm resize-y outline-none transition-colors focus:border-blue-400 focus:ring-2 focus:ring-blue-500" />
            </div>
            <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Выполнить до</label>
                <DatePicker aria-label="Срок выполнения" withTime value={due} onChange={setDue} />
              </div>
              <div>
                <label className="text-xs text-gray-500 mb-1 block">Срочность</label>
                <div className="relative">
                  <Select aria-label="Срочность" value={priority} onChange={setPriority}>
                    <SelectOption>Высокий</SelectOption><SelectOption>Средний</SelectOption><SelectOption>Низкий</SelectOption>
                  </Select>
                  <ChevronDown className="absolute right-2.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400 pointer-events-none" />
                </div>
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="text-xs text-gray-500 mb-1 block">Ответственные</label>
              <AssigneePicker value={assigneeIds} onChange={setAssigneeIds} />
            </div>
            {error && <p role="alert" className="sm:col-span-2 rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p>}
            <div className="sticky bottom-0 z-10 -mx-4 -mb-4 sm:-mx-5 sm:-mb-5 sm:col-span-2 flex flex-wrap justify-end gap-2 border-t bg-card p-4 sm:px-5">
              <Button variant="outline" type="button" onClick={onClose} size="sm">Отмена</Button>
              <Button type="submit" variant="blue" disabled={loading}>
                <Save className="w-3.5 h-3.5 mr-1" />{loading ? "Сохранение..." : "Добавить"}
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
