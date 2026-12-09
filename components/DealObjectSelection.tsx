"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import RecordPicker from "@/components/RecordPicker";
import { catalogDirection, DEAL_OBJECT_CATEGORIES, type DealObjectRef, type DealObjectPreview } from "@/lib/deal-object-catalog";

export function useDealObjectPreview(ref: DealObjectRef | undefined, category: string, preloaded?: DealObjectPreview) {
  const key = ref ? new URLSearchParams({ source: ref.source, id: ref.id, category }).toString() : "";
  const [result, setResult] = useState<{ key: string; data?: DealObjectPreview; error?: string }>();
  useEffect(() => {
    if (!key || preloaded) return;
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
  }, [key, preloaded]);
  return key && preloaded ? { key, data: preloaded, error: undefined } : result?.key === key ? result : undefined;
}

export default function DealObjectSelection({ onSelect, disabled, category }: {
  onSelect: (ref: DealObjectRef) => void;
  disabled: boolean;
  category: string;
}) {
  const [source, setSource] = useState<(typeof DEAL_OBJECT_CATEGORIES)[number]["value"] | null>(null);
  const direction = catalogDirection(category) === "arenda" ? "аренды" : "продажи";
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Выбрать объект из базы">
        {DEAL_OBJECT_CATEGORIES.map(option => (
          <Button key={option.value} type="button" variant={source === option.value ? "blue" : "outline"}
            disabled={disabled} aria-pressed={source === option.value} onClick={() => setSource(option.value)}>
            {option.value === "properties" ? "Из наших объектов" : "Из сохранённых с Крыши"}
          </Button>
        ))}
      </div>
      {source && <>
        <p className="text-xs text-muted-foreground">
          Доступны активные объекты для {direction} и объекты без указанного направления.
        </p>
        <RecordPicker key={source} endpoint={"/api/deals/complete?" + new URLSearchParams({ category })}
          categories={DEAL_OBJECT_CATEGORIES.filter(option => option.value === source)} categoryLabel="Источник объекта"
          busy={disabled} confirmLabel="Выбрать объект" onCancel={() => setSource(null)}
          onConfirm={record => {
            onSelect({ source: record.table === "properties" ? "ours" : "krisha", id: record.id });
            setSource(null);
          }} />
      </>}
    </div>
  );
}
