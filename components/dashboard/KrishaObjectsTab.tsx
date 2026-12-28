"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import {
  Archive, Bookmark, Building2, CheckCircle2, ChevronLeft, ChevronRight, Ellipsis, ExternalLink, Link2,
  Loader2, Plus, RotateCcw, Search, Trash2, X,
} from "lucide-react";
import FilterPanel from "@/components/dashboard/FilterPanel";
import KrishaObjectModal, { formatRemovedDate, krishaDealStatus, type KrishaObject } from "@/components/dashboard/KrishaObjectModal";
import KrishaLinkForm from "@/components/dashboard/KrishaLinkForm";
import KrishaPhoto from "@/components/dashboard/KrishaPhoto";
import SendToClientModal from "@/components/dashboard/SendToClientModal";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useEscapeKey } from "@/lib/use-escape";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { propertyDisplayTitle } from "@/lib/property-title";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectOption } from "@/components/ui/select";
import { formatMoney } from "@/lib/format";
import { OWN_KRISHA_PROFILE_ID } from "@/lib/krisha-filters";
import { krishaListingUrl } from "@/lib/krisha-links";
import { KRISHA_CATALOGUE_LABELS, KRISHA_PAGE_SIZE, krishaCatalogueStatus, type KrishaCatalogueStatus } from "@/lib/krisha-catalogue";
import { useProfile } from "@/lib/profile-context";
import { cn } from "@/lib/utils";

const AssignTaskModal = dynamic(() => import("@/components/AssignTaskModal"), { ssr: false });

type Catalogue = {
  items: KrishaObject[];
  hasNext: boolean;
  key: string;
};

const emptyCatalogue: Catalogue = { items: [], hasNext: false, key: "" };

async function countListings(filters: string, signal: AbortSignal): Promise<number> {
  const response = await fetch("/api/krisha?part=count&" + filters, { signal });
  const result = await response.json();
  if (!response.ok || !Number.isSafeInteger(result.total)) throw new Error("Не удалось обновить каталог");
  return result.total;
}

function ManageListingMenu({ item, busy, showLabel, onChange }: {
  item: KrishaObject; busy: boolean; showLabel: boolean; onChange: (to: KrishaCatalogueStatus | "delete") => void;
}) {
  const status = krishaCatalogueStatus(item.is_active);
  if (!status) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger disabled={busy} aria-label={"Действия с объявлением №" + item.krisha_id}
        className={buttonVariants({ variant: "outline", size: showLabel ? "default" : "icon-sm" })}>
        <Ellipsis className="size-4" />{showLabel && "Действия"}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {status === "saved" ? (
          <DropdownMenuItem onClick={() => onChange("inactive")}><Archive className="size-4" />В архив</DropdownMenuItem>
        ) : (
          <DropdownMenuItem onClick={() => onChange("saved")}><RotateCcw className="size-4" />Вернуть в сохранённые</DropdownMenuItem>
        )}
        <DropdownMenuItem className="text-red-600 hover:text-red-700 focus:text-red-700" onClick={() => onChange("delete")}>
          <Trash2 className="size-4" />Удалить объявление
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function ListingRow({ item, onOpen, onPick, manage }: {
  item: KrishaObject; onOpen: () => void; onPick: () => void; manage?: ReactNode;
}) {
  const title = item.prop_type ? propertyDisplayTitle(item) : item.title || propertyDisplayTitle(item);
  const characteristics = [
    item.rooms, item.area, item.floor && item.floor + " эт.",
    item.complex_name && "ЖК " + item.complex_name.replace(/^ЖК\s*/i, ""),
  ].filter(Boolean).join(" · ");
  const place = [item.address, item.district].filter(Boolean).join(" · ");
  const price = item.price ? formatMoney(item.price) + (item.deal_type === "Аренда" ? "/мес" : "") : item.price_text;
  const status = krishaCatalogueStatus(item.is_active);
  const dealStatus = krishaDealStatus(item);
  const statusDate = formatRemovedDate(item.removed_at || item.last_seen_at);

  return (
    <li className="group relative cursor-pointer grid gap-x-5 gap-y-3 px-4 py-4 transition-colors hover:bg-gray-50 sm:px-5 lg:grid-cols-[minmax(0,1fr)_9rem_17rem] lg:items-center">
      <div className="flex min-w-0 items-start gap-3">
        <span className="relative grid h-16 w-20 shrink-0 place-items-center overflow-hidden rounded-lg bg-muted text-muted-foreground sm:h-20 sm:w-28">
          {item.prop_type ? <Building2 className="size-5" aria-hidden="true" /> : <Link2 className="size-5" aria-hidden="true" />}
          <KrishaPhoto url={item.image_url} />
        </span>
        <div className="min-w-0 space-y-1">
          <button type="button" onClick={onOpen}
            className="block max-w-full text-left text-sm font-semibold text-foreground break-words hover:text-blue-600 hover:underline after:absolute after:inset-0 after:z-[1] after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-blue-500">
            {title}
          </button>
          {(place || characteristics) && (
            <p className="text-xs leading-relaxed text-muted-foreground">{[place, characteristics].filter(Boolean).join(" · ")}</p>
          )}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <span>№ {item.krisha_id}</span>
            {item.deal_type && <Badge variant="secondary">{item.deal_type}</Badge>}
            {dealStatus && <Badge variant="secondary">{dealStatus} в CRM</Badge>}
            {status === "inactive" && <Badge variant="secondary">{statusDate ? "В архиве с " + statusDate : "В архиве"}</Badge>}
          </div>
        </div>
      </div>
      <div className="pl-[5.75rem] sm:pl-[7.75rem] lg:pl-0">
        <p className={cn("text-sm tabular-nums", price ? "text-base font-semibold tabular-nums text-foreground dark:text-price" : "text-muted-foreground")}>{price || "Цена не указана"}</p>
        {item.listing_updated && <p className="mt-0.5 text-xs text-muted-foreground">{item.listing_updated}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2 lg:justify-end [&>button]:relative [&>button]:z-10 [&>a]:relative [&>a]:z-10">
        {status === "saved" && !dealStatus && <Button onClick={onPick} variant="outline" size="sm"
          aria-label={"В подборку: " + title} className="text-blue-600 hover:text-blue-700">
          <Plus className="size-4" /> В подборку
        </Button>}
        <a href={krishaListingUrl(item.krisha_id)} target="_blank" rel="noreferrer"
          aria-label={"На Krisha.kz: " + title + " (новая вкладка)"}
          className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-blue-600 hover:bg-blue-50 hover:underline">
          На Krisha.kz <ExternalLink className="size-3.5" />
        </a>
        {manage}
      </div>
    </li>
  );
}

export default function KrishaObjectsTab() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const objectParam = searchParams.get("object");
  const role = useProfile().currentProfile?.role;
  const canManage = role === "admin" || role === "manager";

  const [mode, setMode] = useState<KrishaCatalogueStatus>("saved");
  const [scope, setScope] = useState("all");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(1);
  const [refresh, setRefresh] = useState(0);
  const [catalogue, setCatalogue] = useState(emptyCatalogue);
  const [count, setCount] = useState<{ key: string; total: number }>();
  const previousQuery = useRef(query);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState<"add" | "search" | null>(null);
  const [selected, setSelected] = useState<KrishaObject | null>(null);
  const [resolved, setResolved] = useState<KrishaObject | null>(null);
  const [lastObjectParam, setLastObjectParam] = useState(objectParam);
  if (objectParam !== lastObjectParam) {
    setLastObjectParam(objectParam);
    setSelected(null);
    setResolved(null);
  }
  const [objectError, setObjectError] = useState<{ id: string; message: string }>();
  const [linkToPick, setLinkToPick] = useState<{ krisha_url: string; preview?: Record<string, string> } | null>(null);
  useEscapeKey(() => setPanel(null), panel === "add" && !linkToPick);
  const [picking, setPicking] = useState<KrishaObject | null>(null);
  const [taskFor, setTaskFor] = useState<KrishaObject | null>(null);
  const [notice, setNotice] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<KrishaObject | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<KrishaObject | null>(null);
  const [changing, setChanging] = useState(false);
  const [actionError, setActionError] = useState("");

  const params = new URLSearchParams({ q: query.trim(), status: mode });
  if (scope === "own") params.set("owner", String(OWN_KRISHA_PROFILE_ID));
  const filters = params.toString();
  const key = refresh + ":" + filters;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const typing = query && query !== previousQuery.current;
    previousQuery.current = query;
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/krisha?part=items&page=" + page + "&" + filters, { signal });
        const data = await response.json();
        if (!response.ok || !Array.isArray(data.items)) throw new Error(data.error || "Не удалось загрузить объявления");
        if (signal.aborted) return;

        if (page > 1 && !data.items.length) {
          // Several pages may have disappeared while this tab was open.
          const total = await countListings(filters, signal);
          if (signal.aborted) return;
          setCount({ key, total });
          setPage(Math.max(1, Math.min(page - 1, Math.ceil(total / KRISHA_PAGE_SIZE))));
          return;
        }
        const shown = (page - 1) * KRISHA_PAGE_SIZE + data.items.length;
        const hasNext = data.hasNext ?? (data.totalPages > page);
        setCount(previous => {
          if (!hasNext) return { key, total: shown };
          return previous?.key === key && previous.total > shown ? previous : undefined;
        });
        setCatalogue({ items: data.items, hasNext, key });
        setError("");
        setLoading(false);
      } catch (cause) {
        if (signal.aborted) return;
        setError(cause instanceof Error ? cause.message : "Не удалось загрузить объявления");
        setLoading(false);
      }
    }, typing ? 250 : 0);

    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [filters, key, page, query]);

  // The extra row enables paging immediately. Only count multi-page results,
  // once per filter selection, without delaying cards or repeating on every page.
  const needsCount = catalogue.key === key && catalogue.hasNext && count?.key !== key;
  useEffect(() => {
    if (!needsCount) return;
    const controller = new AbortController();
    countListings(filters, controller.signal)
      .then(total => {
        if (!controller.signal.aborted) setCount({ key, total });
      })
      .catch(() => { /* The list and pagination remain usable without a count. */ });
    return () => controller.abort();
  }, [filters, key, needsCount]);

  const total = count?.key === key ? count.total : null;

  const listedObject = objectParam ? catalogue.items.find(item => String(item.krisha_id) === objectParam) : undefined;
  const visibleObject = selected ?? listedObject ?? resolved;
  useEffect(() => {
    if (!objectParam || listedObject || resolved) return;
    const controller = new AbortController();
    fetch("/api/objects?krisha_id=" + encodeURIComponent(objectParam), { signal: controller.signal })
      .then(async response => {
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok || !data.item) throw new Error("Объявление недоступно");
        setObjectError(undefined);
        setResolved(data.item);
      })
      .catch(() => {
        if (!controller.signal.aborted) setObjectError({ id: objectParam, message: "Не удалось открыть объявление" });
      });
    return () => controller.abort();
  }, [objectParam, listedObject, resolved]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(""), 6000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function closeSelected() {
    if (objectParam) {
      const params = new URLSearchParams(searchParams.toString());
      params.delete("object");
      window.history.replaceState(null, "", pathname + (params.size ? "?" + params : ""));
    }
    setSelected(null);
    setResolved(null);
  }

  function changePage(next: number) {
    setLoading(true);
    setPage(next);
  }

  function changeMode(next: KrishaCatalogueStatus) {
    if (next === mode) return;
    setActionError("");
    setMode(next);
    changePage(1);
  }

  function reload() {
    setLoading(true);
    setRefresh(value => value + 1);
  }

  function onAdded(clientName: string) {
    setNotice("Объявление добавлено в подборку клиента «" + clientName + "»");
    if (linkToPick) {
      setPanel(null);
      reload();
    }
    setPicking(null);
    setLinkToPick(null);
  }

  async function changeListing(item: KrishaObject, to: KrishaCatalogueStatus | "delete") {
    const from = krishaCatalogueStatus(item.is_active);
    if (!from || changing) return;
    setChanging(true);
    setActionError("");
    try {
      const endpoint = "/api/krisha/" + item.krisha_id;
      const response = to === "delete"
        ? await fetch(endpoint + "?from=" + from, { method: "DELETE" })
        : await fetch(endpoint, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ from, to }),
        });
      const data = await response.json().catch(() => ({}));
      if (response.status === 404 || (response.status === 409 && data.code !== "linked")) {
        if (visibleObject?.krisha_id === item.krisha_id) closeSelected();
        reload();
      }
      if (!response.ok) throw new Error(data.error || "Не удалось изменить статус объявления");
      if (visibleObject?.krisha_id === item.krisha_id) closeSelected();
      reload();
      setNotice({
        saved: "Объявление возвращено в сохранённые",
        inactive: "Объявление перенесено в архив",
        delete: "Объявление удалено",
      }[to]);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "Не удалось изменить статус объявления");
    } finally {
      setChanging(false);
    }
  }

  function manageListing(item: KrishaObject, showLabel = false) {
    if (!canManage) return null;
    return <ManageListingMenu item={item} busy={changing} showLabel={showLabel} onChange={to => {
      setActionError("");
      if (to === "delete") setDeleteTarget(item);
      else if (to === "inactive") setArchiveTarget(item);
      else void changeListing(item, to);
    }} />;
  }

  const modes = ["saved", "inactive"] as const;
  const emptyTitle = {
    saved: "Сохранённых объявлений пока нет",
    inactive: "В архиве пока пусто",
  }[mode];

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">Krisha.kz</h1>
          <p className="mt-1 text-sm text-muted-foreground">Объявления и подборки клиентов</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" className={cn("text-blue-600 hover:text-blue-700", panel === "search" && "bg-blue-50")}
            aria-expanded={panel === "search"} aria-controls="krisha-market-search"
            onClick={() => setPanel(panel === "search" ? null : "search")}>
            <Search className="size-4" /> Поиск на Krisha.kz
          </Button>
          <Button variant="blue" aria-expanded={panel === "add"} aria-controls="krisha-add-link"
            onClick={() => setPanel(panel === "add" ? null : "add")}>
            <Plus className="size-4" /> Добавить ссылку
          </Button>
        </div>
      </header>

      {panel === "add" && <div id="krisha-add-link" className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onMouseDown={e => { if (e.target === e.currentTarget) setPanel(null); }}>
        <section role="dialog" aria-modal="true" aria-label="Добавить объявление" className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-2xl border bg-card shadow-xl">
          <header className="flex items-center justify-between border-b px-5 py-4"><h2 className="text-lg font-semibold">Добавить объявление</h2><Button size="icon" variant="ghost" aria-label="Закрыть" onClick={() => setPanel(null)}><X className="size-4" /></Button></header>
          <div className="space-y-4 p-5">
            <KrishaLinkForm buttonLabel="Сохранить" autoFocus onAddToClient={(url, preview) => setLinkToPick({ krisha_url: url, preview })} onAdd={async (url, preview) => {
              const res = await fetch("/api/objects", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ krisha_url: url, preview }) });
              const data = await res.json();
              if (!res.ok) throw new Error(data.error || "Не удалось добавить объявление");
              setPanel(null); setMode("saved"); setPage(1); setQuery(""); reload();
              setNotice(data.hasDetails ? "Объявление сохранено в каталоге CRM" : "Ссылка сохранена. Для подбора добавьте характеристики по этой же ссылке.");
            }} />
            <p className="text-xs text-muted-foreground">Сохранённое объявление появится в каталоге. Его можно связать с клиентом или собственником позже.</p>
          </div>
        </section>
      </div>}
      <section id="krisha-market-search" hidden={panel !== "search"}>
        {panel === "search" && <FilterPanel />}
      </section>

      {notice && (
        <div role="status" className="flex items-center justify-between gap-3 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
          <span className="flex items-center gap-2"><CheckCircle2 className="size-4 shrink-0" />{notice}</span>
          <Button size="icon-xs" variant="ghost" aria-label="Закрыть уведомление" onClick={() => setNotice("")}><X className="size-4" /></Button>
        </div>
      )}

      {objectError && objectError.id === objectParam && !visibleObject &&
        <p role="alert" className="text-sm text-red-700">{objectError.message}</p>}
      {actionError && !visibleObject && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{actionError}</p>}

      <section aria-label="Каталог объявлений" className="crm-panel overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2 sm:px-5">
          <div className="flex flex-wrap gap-1" role="group" aria-label="Раздел каталога">
            {modes.map(tab => (
              <Button key={tab} variant={mode === tab ? "blue" : "ghost"} aria-pressed={mode === tab} onClick={() => changeMode(tab)}>
                {tab === "saved" ? <Bookmark className="size-4" /> : <Archive className="size-4" />}
                {KRISHA_CATALOGUE_LABELS[tab]}
              </Button>
            ))}
          </div>
          <a href="https://krisha.kz/my/" target="_blank" rel="noreferrer"
            className="inline-flex min-h-9 items-center gap-1.5 rounded-md px-2 text-sm font-medium text-blue-600 hover:bg-blue-50 hover:underline">
            Кабинет Krisha.kz <ExternalLink className="size-3.5" />
          </a>
        </div>

        <div className="flex flex-col gap-2.5 px-4 py-4 sm:flex-row sm:items-center sm:px-5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input className="h-9 bg-white pl-10 pr-9 text-sm" aria-label="Поиск по каталогу" placeholder="Адрес, название, номер или ссылка"
              value={query} maxLength={2048} onChange={event => {
                setQuery(event.target.value);
                changePage(1);
              }} />
            {query && (
              <Button className="absolute right-1 top-1/2 -translate-y-1/2" size="icon-xs" variant="ghost" aria-label="Очистить поиск"
                onClick={() => { setQuery(""); changePage(1); }}><X className="size-4" /></Button>
            )}
          </div>
          <Select aria-label="Чьи объявления" value={scope} onChange={value => {
            if (scope === value) return;
            setScope(value);
            changePage(1);
          }} className="w-full sm:w-52">
            <SelectOption value="all">Все объявления</SelectOption>
            <SelectOption value="own">Объявления агентства</SelectOption>
          </Select>
        </div>

        <div className="border-t" aria-busy={loading}>
          {loading ? (
            <div role="status" className="flex min-h-44 items-center justify-center gap-2 px-4 py-8 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin text-blue-600" /> Загружаем объявления…
            </div>
          ) : error ? (
            <div role="alert" className="grid min-h-44 justify-items-center content-center gap-3 px-4 py-8 text-center">
              <p className="text-sm text-red-700">{error}</p>
              <Button variant="blue" onClick={reload}>Повторить</Button>
            </div>
          ) : catalogue.items.length === 0 ? (
            <div className="grid min-h-48 justify-items-center content-center gap-2 px-4 py-8 text-center">
              <span className="mb-1 grid size-12 place-items-center rounded-xl bg-blue-50 text-blue-600">
                {mode === "saved" ? <Bookmark className="size-5" /> : <Archive className="size-5" />}
              </span>
              <h2 className="font-semibold text-foreground">{query ? "Объявления не найдены" : emptyTitle}</h2>
              {query ? (
                <Button variant="outline" onClick={() => { setQuery(""); changePage(1); }}>Очистить поиск</Button>
              ) : mode === "saved" && (
                <p className="text-sm text-muted-foreground">{scope === "own" ? "Выберите «Все объявления», чтобы посмотреть общий список." : "Добавьте ссылку с Krisha.kz в подборку клиента."}</p>
              )}
            </div>
          ) : (
            <>
              <div className="hidden gap-5 border-b bg-muted/50 px-5 py-2 text-xs font-medium text-muted-foreground lg:grid lg:grid-cols-[minmax(0,1fr)_9rem_17rem]">
                <span>Объявление</span><span>Цена в базе</span><span className="text-right">Действия</span>
              </div>
              <ul className="divide-y">
                {catalogue.items.map(item => <ListingRow key={item.krisha_id} item={item}
                  onOpen={() => { setActionError(""); setSelected(item); }} onPick={() => setPicking(item)} manage={manageListing(item)} />)}
              </ul>
              <footer className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 text-sm text-muted-foreground sm:px-5">
                <span>{total === null ? "На странице: " + catalogue.items.length : "Всего: " + total.toLocaleString("ru-RU")}</span>
                {(page > 1 || catalogue.hasNext) && (
                  <nav aria-label="Страницы каталога" className="flex items-center gap-2">
                    <Button size="icon-sm" variant="outline" aria-label="Предыдущая страница" disabled={page === 1}
                      onClick={() => changePage(page - 1)}><ChevronLeft className="size-4" /></Button>
                    <span className="tabular-nums">Страница {page}{total !== null && " из " + Math.ceil(total / KRISHA_PAGE_SIZE)}</span>
                    <Button size="icon-sm" variant="outline" aria-label="Следующая страница" disabled={!catalogue.hasNext}
                      onClick={() => changePage(page + 1)}><ChevronRight className="size-4" /></Button>
                  </nav>
                )}
              </footer>
            </>
          )}
        </div>
      </section>
      <p className="text-xs text-muted-foreground">Цену и статус объявления проверяйте на Krisha.kz.</p>

      {visibleObject && (
        <KrishaObjectModal key={visibleObject.krisha_id} item={visibleObject} onClose={closeSelected}
          overlayOpen={!!picking || !!taskFor || !!deleteTarget || !!archiveTarget} actionError={actionError}
          onSendToClient={setPicking} onCreateTask={setTaskFor} manage={manageListing(visibleObject, true)} />
      )}
      <ConfirmDialog open={!!archiveTarget} title="Перенести объявление в архив?" message={archiveTarget ? propertyDisplayTitle(archiveTarget) : "Объявление исчезнет из активного каталога."}
        confirmLabel="В архив" onCancel={() => setArchiveTarget(null)} onConfirm={() => { if (archiveTarget) void changeListing(archiveTarget, "inactive"); setArchiveTarget(null); }} />
      <ConfirmDialog open={!!deleteTarget} title="Удалить объявление?"
        message={deleteTarget ? propertyDisplayTitle(deleteTarget) : "Объявление Krisha"}
        hint="Удаление из CRM окончательное. Если объявление связано с другими записями, используйте архив."
        onCancel={() => setDeleteTarget(null)}
        onConfirm={() => {
          if (!deleteTarget) return;
          setDeleteTarget(null);
          void changeListing(deleteTarget, "delete");
        }} />
      {linkToPick && (
        <SendToClientModal object={{ source: "krisha", ...linkToPick }}
          onClose={() => setLinkToPick(null)} onDone={onAdded} />
      )}
      {picking && (
        <SendToClientModal object={{ source: "krisha", krisha_id: picking.krisha_id, listing: { ...picking } }}
          onClose={() => setPicking(null)} onDone={onAdded} />
      )}
      {taskFor && (
        <AssignTaskModal clientName={"Объект Krisha №" + taskFor.krisha_id}
          context={{ table: "objects", id: String(taskFor.krisha_id) }} krishaListing={taskFor}
          defaultTitle={"Объект Krisha №" + taskFor.krisha_id}
          defaultDescription={[propertyDisplayTitle(taskFor), krishaListingUrl(taskFor.krisha_id)].filter(Boolean).join("\n")}
          onClose={() => setTaskFor(null)} />
      )}
    </div>
  );
}
