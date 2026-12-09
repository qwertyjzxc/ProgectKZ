"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectOption } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { recordOptionKey, type RecordOption } from "@/lib/crm-record-picker";

type Category = { value: string; label: string; placeholder: string };
type Result = { sourceKey: string; requestKey: string; items: RecordOption[]; hasNext: boolean; total?: number; error?: string };
const SEARCH_DELAY_MS = 140;
const CACHE_TTL_MS = 10_000;
const CACHE_LIMIT = 12;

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
  const [typing, setTyping] = useState(false);
  const [result, setResult] = useState<Result>();
  const cache = useRef(new Map<string, { at: number; result: Result }>());
  const [selectedKey, setSelected] = useState("");
  const radioGroup = useId();
  const category = categories.find(item => item.value === categoryValue) ?? categories[0];
  const term = query.trim();
  const params = new URLSearchParams({ catalogue: category.value, q: term, page: String(page) });
  const url = endpoint + (endpoint.includes("?") ? "&" : "?") + params.toString();
  const sourceKey = endpoint + "|" + category.value;
  const requestKey = url + ":" + retry;
  const current = result?.requestKey === requestKey ? result : undefined;
  const previous = result?.sourceKey === sourceKey ? result : undefined;
  const previousItems = previous?.items ?? [];
  const items = current?.items ?? previousItems;
  const selected = current?.items.find(item => recordOptionKey(item) === selectedKey && !blocked?.has(selectedKey));

  useEffect(() => {
    const controller = new AbortController();
    const cached = cache.current.get(url);
    const fresh = cached && Date.now() - cached.at < CACHE_TTL_MS;
    const timer = window.setTimeout(async () => {
      if (fresh) {
        setResult({ ...cached.result, requestKey });
        return;
      }
      try {
        const response = await fetch(url, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok || !Array.isArray(data.items)) throw new Error(data.error || "Не удалось загрузить список");
        if (controller.signal.aborted) return;
        const next = { sourceKey, requestKey, items: data.items, hasNext: data.hasNext,
          total: typeof data.total === "number" ? data.total : undefined };
        cache.current.delete(url);
        cache.current.set(url, { at: Date.now(), result: next });
        if (cache.current.size > CACHE_LIMIT) {
          const oldest = cache.current.keys().next().value;
          if (oldest !== undefined) cache.current.delete(oldest);
        }
        setResult(next);
      } catch (error) {
        if (!controller.signal.aborted) setResult({ sourceKey, requestKey, items: [], hasNext: false,
          error: error instanceof Error ? error.message : "Не удалось загрузить список" });
      }
    }, term && typing && !fresh ? (term.length < 3 ? 220 : SEARCH_DELAY_MS) : 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [requestKey, sourceKey, term, typing, url]);

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-col gap-2 border-b p-3 sm:flex-row">
        {categories.length > 1 && <Select aria-label={categoryLabel} value={category.value} disabled={busy} className="w-full sm:w-56"
          onChange={value => { setCategory(value); setQuery(""); setPage(1); setSelected(""); setTyping(false); }}>
          {categories.map(item => <SelectOption key={item.value} value={item.value}>{item.label}</SelectOption>)}
        </Select>}
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Фильтр списка" placeholder={category.placeholder} value={query} maxLength={120}
            disabled={busy} className="h-9 pl-9" onChange={event => {
              const next = event.target.value;
              setQuery(next);
              if (next.trim() !== term) { setPage(1); setSelected(""); setTyping(true); }
            }} />
        </div>
      </div>
      <div aria-busy={!current}>
        {!current && <p role="status" className={cn("flex items-center gap-2 text-sm text-muted-foreground", items.length ? "px-4 py-1.5" : "p-5")}>
          <Loader2 className="size-4 animate-spin text-blue-600" />{items.length ? "Обновляем список…" : "Загружаем список…"}
        </p>}
        {current?.error ? <div className="flex flex-wrap items-center gap-3 p-4">
          <p role="alert" className="text-sm text-red-600">{current.error}</p>
          <Button size="sm" variant="outline" onClick={() => { setTyping(false); setRetry(value => value + 1); }}>Повторить</Button>
        </div> : items.length ? (
          <fieldset disabled={!current} className={cn("max-h-[21rem] divide-y overflow-y-auto", !current && "opacity-50")}>
            <legend className="sr-only">Выберите карточку</legend>
            {items.map(item => {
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
        ) : current && <p className="p-5 text-sm text-muted-foreground">{term ? "По этому запросу ничего не найдено" : "В списке пока нет доступных карточек"}</p>}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t p-3">
        <div className="flex items-center gap-1 text-xs text-muted-foreground">
          {current?.total !== undefined && <span className="mr-2 tabular-nums">{term ? "Найдено" : "Доступно"} {current.total}</span>}
          {(page > 1 || (current ?? previous)?.hasNext) && <>
            <Button variant="outline" size="icon-sm" aria-label="Предыдущая страница" disabled={busy || !current || page === 1}
              onClick={() => { setPage(page - 1); setSelected(""); setTyping(false); }}><ChevronLeft className="size-4" /></Button>
            <span className="px-1 tabular-nums">{page}</span>
            <Button variant="outline" size="icon-sm" aria-label="Следующая страница" disabled={busy || !current?.hasNext}
              onClick={() => { setPage(page + 1); setSelected(""); setTyping(false); }}><ChevronRight className="size-4" /></Button>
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
