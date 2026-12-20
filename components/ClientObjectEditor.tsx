"use client";

import DatePicker from "@/components/DatePicker";
import { Select, SelectOption } from "@/components/ui/select";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useProfile, profileName } from "@/lib/profile-context";
import { CLIENT_OBJECT_STATUS_LABELS, viewingLocalValue, type ClientObjectItem, type ClientObjectStatus } from "@/lib/client-objects";

const DETAILS = [
  { key: "client_comment", label: "Комментарий клиента" },
  { key: "broker_comment", label: "Комментарий брокера" },
  { key: "viewing_result", label: "Результат просмотра" },
  { key: "rejection_reason", label: "Причина отказа" },
] as const;

export default function ClientObjectEditor({ item, initialStatus, busy, error, onSave, onCancel }: {
  item: ClientObjectItem;
  initialStatus: ClientObjectStatus;
  busy: boolean;
  error: string;
  onSave: (patch: Record<string, unknown>) => void;
  onCancel: () => void;
}) {
  const { currentProfile, allProfiles } = useProfile();
  const [status, setStatus] = useState(initialStatus);
  const [validationError, setValidationError] = useState("");
  const [date, setDate] = useState(() => initialStatus === "viewing_scheduled" && item.status !== "viewing_scheduled"
    ? ""
    : viewingLocalValue(item.viewing_at));
  const [details, setDetails] = useState(() => ({
    client_comment: item.client_comment,
    broker_comment: item.broker_comment,
    viewing_result: item.viewing_result,
    rejection_reason: item.rejection_reason,
  }));
  const [createTask, setCreateTask] = useState(false);
  const [assigneeId, setAssigneeId] = useState(() => currentProfile?.is_active ? String(currentProfile.id) : "");
  const showDate = status === "viewing_scheduled" || status === "viewed" || !!item.viewing_at;
  const completesViewing = initialStatus === "viewed" && item.status !== "viewed"
    && ["viewed", "interested", "rejected"].includes(status);

  const save = (e: React.FormEvent) => {
    e.preventDefault();
    const missing = [status === "viewing_scheduled" && !date && "дату и время просмотра", status === "viewing_scheduled" && createTask && !assigneeId && "ответственного", status === "rejected" && !details.rejection_reason.trim() && "причину отказа", (completesViewing || (status === "viewed" && item.status !== "viewed")) && !details.viewing_result.trim() && "результат просмотра"].filter(Boolean);
    if (missing.length) { setValidationError("Заполните: " + missing.join(", ")); return; }
    setValidationError("");
    const patch: Record<string, unknown> = {};
    if (status !== item.status) patch.status = status;
    if (completesViewing) patch.complete_viewing = true;
    if (showDate && date !== viewingLocalValue(item.viewing_at)) patch.viewing_at = date;
    for (const { key } of DETAILS) {
      if (details[key].trim() !== item[key]) patch[key] = details[key];
    }
    if (status === "viewing_scheduled" && createTask) {
      patch.create_task = true;
      patch.assignee_id = Number(assigneeId);
    }
    onSave(patch);
  };

  return (
    <form onSubmit={save} className="mt-3 space-y-3 rounded-lg border bg-gray-50/70 p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="space-y-1 text-xs text-gray-700">
          Статус объекта
          <Select aria-label="Статус объекта" value={status} onChange={next => setStatus(next as ClientObjectStatus)}
>
            {Object.entries(CLIENT_OBJECT_STATUS_LABELS).map(([value, label]) => <SelectOption key={value} value={value}>{label}</SelectOption>)}
          </Select>
        </label>
        {showDate && (
          <label className="space-y-1 text-xs text-gray-700">
            Дата и время просмотра (Алматы)
            <DatePicker aria-label="Дата просмотра (Алматы)" withTime required={status === "viewing_scheduled"} value={date} onChange={setDate} />
          </label>
        )}
      </div>
      <div className="grid gap-3 md:grid-cols-2">
      {DETAILS.map(({ key, label }) => {
        const required = (key === "viewing_result" && (completesViewing || (status === "viewed" && item.status !== "viewed")))
          || (key === "rejection_reason" && status === "rejected");
        if ((key === "viewing_result" || key === "rejection_reason") && !required &&
            !item[key] && !(key === "viewing_result" && (status === "viewed" || !!item.viewed_at))) return null;
        return (
          <label key={key} className="block space-y-1 text-xs text-gray-700">
            {label}{required && " *"}
            <textarea value={details[key]} aria-required={required} maxLength={2000} rows={2}
              onChange={e => setDetails(prev => ({ ...prev, [key]: e.target.value }))}
              className="block w-full rounded-lg border bg-white p-2 text-sm" />
          </label>
        );
      })}
      </div>
      {status === "viewing_scheduled" && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={createTask} onChange={e => setCreateTask(e.target.checked)} />
            Создать задачу на просмотр
          </label>
          {createTask && (
            <label className="block space-y-1 text-xs text-gray-700">
              Ответственный за новую задачу
              <Select aria-label="Ответственный за новую задачу" value={assigneeId} onChange={setAssigneeId}
>
                <SelectOption value="">Выберите сотрудника</SelectOption>
                {allProfiles.filter(p => p.is_active).map(p => <SelectOption key={p.id} value={p.id}>{profileName(p) || p.username}</SelectOption>)}
              </Select>
            </label>
          )}
        </div>
      )}
      {(validationError || error) && <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{validationError || error}</p>}
      <div className="flex justify-end gap-2">
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={onCancel}>Отмена</Button>
        <Button type="submit" size="sm" disabled={busy}>{busy ? "Сохранение…" : "Сохранить"}</Button>
      </div>
    </form>
  );
}
