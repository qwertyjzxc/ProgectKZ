"use client";

import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import RecordPicker from "@/components/RecordPicker";
import { catalogDirection, DEAL_OBJECT_CATEGORIES, type DealObjectRef, type DealObjectPreview } from "@/lib/deal-object-catalog";

export function useDealObjectPreview(ref: DealObjectRef | undefined, category: string) {
  const key = ref ? new URLSearchParams({ source: ref.source, id: ref.id, category }).toString() : "";
  const [result, setResult] = useState<{ key: string; data?: DealObjectPreview; error?: string }>();
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    fetch("/api/deals/complete?" + key, { signal: controller.signal })
      .then(async res => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Не удалось проверить объект");
        if (!controller.signal.aborted) setResult({ key, data });
      })
      .catch(error => {
        if (!controller.signal.aborted) setResult({ key, error: error.message });
      });
    return () => controller.abort();
  }, [key]);
  return result?.key === key ? result : undefined;
}

export default function DealObjectSelection({ onSelect, disabled, category, selected }: {
  onSelect: (ref: DealObjectRef) => void;
  disabled: boolean;
  category: string;
  selected?: DealObjectRef;
}) {
  const [open, setOpen] = useState(false);
  const direction = catalogDirection(category) === "arenda" ? "аренды" : "продажи";
  return (
    <div className="space-y-2">
      {!open && <Button variant="outline" disabled={disabled} onClick={() => setOpen(true)}><Plus className="size-4" />{selected ? "Заменить объект" : "Выбрать объект"}</Button>}
      {open && <>
        <p className="text-xs text-muted-foreground">Доступные объекты для {direction} со связанным собственником.</p>
        <RecordPicker endpoint={"/api/deals/complete?" + new URLSearchParams({ category })}
          categories={DEAL_OBJECT_CATEGORIES} categoryLabel="Источник объектов"
          busy={disabled} confirmLabel="Выбрать объект" onCancel={() => setOpen(false)}
          onConfirm={record => {
            onSelect({ source: record.table === "properties" ? "ours" : "krisha", id: record.id });
            setOpen(false);
          }} />
      </>}
    </div>
  );
}
