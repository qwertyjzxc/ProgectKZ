"use client";

import { useEffect, useId, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectOption } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { recordOptionKey, type RecordOption } from "@/lib/crm-record-picker";

type Category = { value: string; label: string; placeholder: string };
type Result = { requestKey: string; items: RecordOption[]; hasNext: boolean; total?: number; error?: string };

export default function RecordPicker({ endpoint, categories, categoryLabel, confirmLabel, busy, blocked, onConfirm, onCancel }: {
  endpoint: string;
  categories: readonly Category[];
  categoryLabel: string;
  confirmLabel: string;
  busy: boolean;
  blocked?: ReadonlySet<string>;
  onConfirm: (record: RecordOption) => void;
  onCancel: () => void;
}) {
  const [categoryValue, setCategory] = useState(categories[0].value);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<Result>();
  const [selectedKey, setSelected] = useState("");
  const radioGroup = useId();
  const category = categories.find(item => item.value === categoryValue) ?? categories[0];
  const term = query.trim();
  const params = new URLSearchParams({ catalogue: category.value, q: term, page: String(page) });
  const url = endpoint + (endpoint.includes("?") ? "&" : "?") + params.toString();
  const requestKey = url + ":" + retry;
  const current = result?.requestKey === requestKey ? result : undefined;
  const selected = current?.items.find(item => recordOptionKey(item) === selectedKey && !blocked?.has(selectedKey));

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch(url, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok || !Array.isArray(data.items)) throw new Error(data.error || "Не удалось загрузить список");
        if (!controller.signal.aborted) setResult({ requestKey, items: data.items, hasNext: data.hasNext,
          total: typeof data.total === "number" ? data.total : undefined });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ requestKey, items: [], hasNext: false,
          error: error instanceof Error ? error.message : "Не удалось загрузить список" });
      }
    }, term ? 220 : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [requestKey, term, url]);

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-col gap-2 border-b p-3 sm:flex-row">
        {categories.length > 1 && <Select aria-label={categoryLabel} value={category.value} disabled={busy} className="w-full sm:w-56"
          onChange={value => { setCategory(value); setQuery(""); setPage(1); setSelected(""); }}>
          {categories.map(item => <SelectOption key={item.value} value={item.value}>{item.label}</SelectOption>)}
        </Select>}
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Фильтр списка" placeholder={category.placeholder} value={query} maxLength={120}
            disabled={busy} className="h-9 pl-9" onChange={event => { setQuery(event.target.value); setPage(1); setSelected(""); }} />
        </div>
      </div>
      <div aria-busy={!current}>
        {!current ? <p role="status" className="flex items-center gap-2 p-5 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin text-blue-600" />Загружаем список…
        </p> : current.error ? <div className="flex flex-wrap items-center gap-3 p-4">
          <p role="alert" className="text-sm text-red-600">{current.error}</p>
          <Button size="sm" variant="outline" onClick={() => setRetry(value => value + 1)}>Повторить</Button>
        </div> : current.items.length ? (
          <fieldset className="max-h-[21rem] divide-y overflow-y-auto">
            <legend className="sr-only">Выберите карточку</legend>
            {current.items.map(item => {
              const key = recordOptionKey(item);
              const unavailable = blocked?.has(key);
              return (
                <label key={key} className={cn("flex cursor-pointer items-center gap-3 px-4 py-2.5",
                  selectedKey === key && "bg-blue-50", unavailable ? "cursor-default" : "hover:bg-muted/50")}>
                  <input type="radio" name={radioGroup} value={key} checked={selectedKey === key} disabled={busy || unavailable}
                    onChange={() => setSelected(key)} className="size-4 shrink-0 accent-blue-600" />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-medium">{item.title}</span>
                    {item.detail && <span className="block break-words text-xs text-muted-foreground">{item.detail}</span>}
                  </span>
                  {unavailable && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Check className="size-3" />Доступ выдан</span>}
                </label>
              );
            })}
          </fieldset>
        ) : <p className="p-5 text-sm text-muted-foreground">{term ? "По этому запросу ничего не найдено" : "В списке пока нет доступных карточек"}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t p-3">
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          {current?.total !== undefined && <span className="mr-2 tabular-nums">{term ? "Найдено" : "Доступно"} {current.total}</span>}
          {(page > 1 || current?.hasNext) && <>
            <Button variant="outline" size="icon-sm" aria-label="Предыдущая страница" disabled={busy || page === 1}
              onClick={() => { setPage(page - 1); setSelected(""); }}><ChevronLeft className="size-4" /></Button>
            <span className="px-1 tabular-nums">{page}</span>
            <Button variant="outline" size="icon-sm" aria-label="Следующая страница" disabled={busy || !current?.hasNext}
              onClick={() => { setPage(page + 1); setSelected(""); }}><ChevronRight className="size-4" /></Button>
          </>}
        </div>
        <div className="ml-auto flex gap-2">
          <Button variant="outline" disabled={busy} onClick={onCancel}>Отмена</Button>
          <Button variant="blue" disabled={busy || !selected} onClick={() => selected && onConfirm(selected)}>
            {busy && <Loader2 className="size-4 animate-spin" />}{confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
