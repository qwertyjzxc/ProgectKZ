"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Home, Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectOption } from "@/components/ui/select";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/format";
import { propertyPhotoImageProps } from "@/lib/property-photos";
import { recordOptionKey, type RecordOption } from "@/lib/crm-record-picker";

type Category = { value: string; label: string; placeholder: string; records?: readonly RecordOption[]; emptyMessage?: string };
type Result = { sourceKey: string; requestKey: string; items: RecordOption[]; hasNext: boolean; total?: number; error?: string };
const SEARCH_DELAY_MS = 140;
const CACHE_TTL_MS = 10_000;
const CACHE_LIMIT = 12;

export default function RecordPicker({ endpoint, categories, categoryLabel, confirmLabel, busy, blocked, blockedLabel = "Доступ выдан", onConfirm, onConfirmMultiple, maxSelection = 20, onCancel }: {
  endpoint: string;
  categories: readonly Category[];
  categoryLabel: string;
  confirmLabel: string;
  busy: boolean;
  blocked?: ReadonlySet<string>;
  blockedLabel?: string;
  onConfirm?: (record: RecordOption) => void;
  onConfirmMultiple?: (records: RecordOption[]) => void;
  maxSelection?: number;
  onCancel: () => void;
}) {
  const [categoryValue, setCategory] = useState(categories[0].value);
  const [query, setQuery] = useState("");
  const [direction, setDirection] = useState("");
  const [propertyType, setPropertyType] = useState("");
  const [page, setPage] = useState(1);
  const [retry, setRetry] = useState(0);
  const [typing, setTyping] = useState(false);
  const [result, setResult] = useState<Result>();
  const cache = useRef(new Map<string, { at: number; result: Result }>());
  const [selectedKey, setSelected] = useState("");
  const [selectedRecords, setSelectedRecords] = useState<RecordOption[]>([]);
  const radioGroup = useId();
  const category = categories.find(item => item.value === categoryValue) ?? categories[0];
  const term = query.trim();
  const localCatalogue = category.records !== undefined;
  const objectCatalogue = category.value === "properties" || category.value === "objects" || localCatalogue;
  const localTerm = term.toLocaleLowerCase("ru");
  const localItems = category.records?.filter(item => !localTerm || [item.title, item.address, item.detail, item.id, item.facts].some(value => value?.toLocaleLowerCase("ru").includes(localTerm))) ?? [];
  const localPageSize = 12;
  const params = new URLSearchParams({ catalogue: category.value, q: term, page: String(page) });
  if (objectCatalogue && direction) params.set("direction", direction);
  if (objectCatalogue && propertyType) params.set("property_type", propertyType);
  const url = endpoint + (endpoint.includes("?") ? "&" : "?") + params.toString();
  const sourceKey = endpoint + "|" + category.value;
  const requestKey = url + ":" + retry;
  const current: Result | undefined = localCatalogue ? {
    sourceKey, requestKey, items: localItems.slice((page - 1) * localPageSize, page * localPageSize),
    hasNext: localItems.length > page * localPageSize, total: localItems.length,
  } : result?.requestKey === requestKey ? result : undefined;
  const previous = result?.sourceKey === sourceKey ? result : undefined;
  const previousItems = previous?.items ?? [];
  const items = current?.items ?? previousItems;
  const selected = current?.items.find(item => recordOptionKey(item) === selectedKey && !blocked?.has(selectedKey));
  const multiple = !!onConfirmMultiple;
  const selectedMultiple = selectedRecords.filter(record => !blocked?.has(recordOptionKey(record)));

  useEffect(() => {
    if (localCatalogue) return;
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
  }, [localCatalogue, requestKey, sourceKey, term, typing, url]);

  return (
    <div className="@container overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-wrap items-center gap-2 border-b bg-gray-50/50 p-3">
        {categories.length > 1 && (objectCatalogue && categories.every(item => item.value === "properties" || item.value === "objects" || item.records !== undefined) ?
          <div className="flex w-full flex-wrap gap-1 rounded-lg bg-gray-100 p-1">
            {categories.map(item => <Button key={item.value} size="sm" variant="ghost" disabled={busy} aria-pressed={category.value === item.value}
              className={cn("flex-1", category.value === item.value && "bg-card text-blue-700 shadow-sm")}
              onClick={() => { setCategory(item.value); setQuery(""); setPage(1); setSelected(""); setTyping(false); }}>{item.label}</Button>)}
          </div> : <Select aria-label={categoryLabel} value={category.value} disabled={busy} className="w-full sm:w-auto sm:max-w-56"
          onChange={value => { setCategory(value); setQuery(""); setPage(1); setSelected(""); setTyping(false); }}>
          {categories.map(item => <SelectOption key={item.value} value={item.value}>{item.label}</SelectOption>)}
        </Select>)}
        <div className="relative min-w-0 basis-full sm:basis-32 sm:flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Фильтр списка" placeholder={objectCatalogue ? "Адрес, ЖК, тип или ID объекта" : category.placeholder} value={query} maxLength={120}
            disabled={busy} className="h-9 pl-9" onChange={event => {
              const next = event.target.value;
              setQuery(next);
              if (next.trim() !== term) { setPage(1); setSelected(""); setTyping(true); }
            }} />
        </div>
        {objectCatalogue && !localCatalogue && <div className="flex w-full flex-wrap gap-2">
          {!endpoint.includes("category=") && <Select aria-label="Направление объекта" className="w-auto flex-1" value={direction} disabled={busy} onChange={value => { setDirection(value); setPage(1); setSelected(""); setTyping(false); }}><SelectOption value="">Все направления</SelectOption><SelectOption value="arenda">Аренда</SelectOption><SelectOption value="pokupka">Продажа</SelectOption></Select>}
          <Select aria-label="Тип недвижимости" className="w-auto flex-1" value={propertyType} disabled={busy} onChange={value => { setPropertyType(value); setPage(1); setSelected(""); setTyping(false); }}><SelectOption value="">Все типы</SelectOption><SelectOption>Квартира</SelectOption><SelectOption>Помещение</SelectOption><SelectOption>Дом</SelectOption><SelectOption>Участок</SelectOption></Select>
        </div>}
      </div>
      <div aria-busy={!current}>
        {!current && <p role="status" className={cn("flex items-center gap-2 text-sm text-muted-foreground", items.length ? "px-4 py-1.5" : "p-5")}>
          <Loader2 className="size-4 animate-spin text-blue-600" />{items.length ? "Обновляем список…" : "Загружаем список…"}
        </p>}
        {current?.error ? <div className="flex flex-wrap items-center gap-3 p-4">
          <p role="alert" className="text-sm text-red-600">{current.error}</p>
          <Button size="sm" variant="outline" onClick={() => { setTyping(false); setRetry(value => value + 1); }}>Повторить</Button>
        </div> : items.length ? (
          <fieldset disabled={!current} className={cn("max-h-[min(50dvh,28rem)] overflow-y-auto p-2", objectCatalogue ? "grid gap-2 @xl:grid-cols-2" : "space-y-1.5", !current && "opacity-50")}>
            <legend className="sr-only">{multiple ? "Выберите карточки" : "Выберите карточку"}</legend>
            {items.map(item => {
              const key = recordOptionKey(item);
              const unavailable = blocked?.has(key);
              const checked = multiple ? selectedMultiple.some(record => recordOptionKey(record) === key) : selectedKey === key;
              return (
                <label key={key} className={cn("flex cursor-pointer items-center gap-3 rounded-lg border px-3 py-3 transition-colors", objectCatalogue ? "border-gray-200 p-2" : "border-transparent",
                  checked && "border-blue-200 bg-blue-50 dark:bg-blue-950/50", unavailable ? "cursor-default opacity-70" : "hover:bg-gray-50")}>
                  <input type={multiple ? "checkbox" : "radio"} name={radioGroup} value={key} checked={checked}
                    disabled={busy || unavailable || (multiple && !checked && selectedMultiple.length >= maxSelection)}
                    onChange={() => {
                      if (!multiple) setSelected(key);
                      else setSelectedRecords(records => checked ? records.filter(record => recordOptionKey(record) !== key) : [...records, item]);
                    }} className="size-4 shrink-0 accent-blue-600" />
                  {objectCatalogue && <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-md bg-gray-100 text-gray-400">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {item.imageUrl ? <img src={propertyPhotoImageProps(item.imageUrl, "thumb").src} alt="" loading="lazy" className="size-full object-cover" /> : <Home className="size-5" />}
                  </span>}
                  <span className="min-w-0 flex-1">
                    {objectCatalogue && <span className="mb-0.5 flex flex-wrap items-baseline gap-x-2"><span className="font-semibold tabular-nums">{item.price ? formatMoney(item.price) : "Цена не указана"}</span><span className="text-xs text-blue-700">{item.direction}</span>{item.rentalPrice && <span className="w-full text-xs text-gray-600">Аренда {formatMoney(item.rentalPrice)}/мес</span>}</span>}
                    <span className="block break-words text-sm font-medium">{objectCatalogue ? item.address || item.title : item.title}</span>
                    <span className="block break-words text-xs text-muted-foreground">{objectCatalogue ? item.facts || item.detail : item.detail}</span>
                    {objectCatalogue && item.table === "objects" && <span className="block text-xs text-gray-500">Krisha №{item.id}</span>}
                  </span>
                  {unavailable && <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Check className="size-3" />{blockedLabel}</span>}
                </label>
              );
            })}
          </fieldset>
        ) : current && <p className="p-5 text-sm text-muted-foreground">{term ? "По этому запросу ничего не найдено" : category.emptyMessage || "В списке пока нет доступных карточек"}</p>}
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
          <Button variant="blue" disabled={busy || (multiple ? selectedMultiple.length === 0 : !selected)}
            onClick={() => multiple ? onConfirmMultiple(selectedMultiple) : selected && onConfirm?.(selected)}>
            {busy && <Loader2 className="size-4 animate-spin" />}{confirmLabel}{multiple && selectedMultiple.length > 0 ? " (" + selectedMultiple.length + ")" : ""}
          </Button>
        </div>
      </div>
    </div>
  );
}
