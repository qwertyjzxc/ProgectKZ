"use client";
import { useListState, useListScroll } from "@/lib/list-memory";

import { DataTable, TableFrame } from "@/components/ui/data-table";
import { useMatchPreferences } from "@/lib/match-preferences";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useSearchParams, usePathname } from "next/navigation";
import { useLinkedRecord } from "@/lib/use-linked-record";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { UserPlus, MoreHorizontal, Archive, Trash2, Edit3, Filter, Search, X, Eye, Check, ChevronDown, Loader2, ArrowLeft, ListTodo, Square, CheckSquare } from "lucide-react";
import { getRentCategoryLabel, type RentCategory } from "@/components/RentCategorySelector";
import Combobox from "@/components/Combobox";
import RoomCountSelect from "@/components/RoomCountSelect";
import DatePicker from "@/components/DatePicker";
import ConfirmDialog from "@/components/ConfirmDialog";
import { TableContact, TableWhatsApp } from "@/components/ui/table-people";
import { formatMoney } from "@/lib/format";
import { acceptsMatches, CLOSED_LOST_STATUS, DEAL_DONE_STATUS, CLIENT_FUNNEL_STATUSES, activeClientStatus } from "@/lib/client-status";
import { formatBudgetRange } from "@/lib/budget-range";
import { parseBudgetRange } from "@/lib/budget-range";
import { useProfile, profileName } from "@/lib/profile-context";

const RENT_TYPE_SINGULAR: Record<RentCategory, string> = {
  houses: "Земля",
  premises: "Помещение",
  apartments: "Квартира",
};

// Площадь в таблице: приоритет — числовой диапазон, легаси-текст — фолбэк
function areaLabel(c: Client): string {
  const u = c.type === "Земля" ? " " + (c.area_unit || "сот") : " м²";
  const min = c.area_min ?? null;
  const max = c.area_max ?? null;
  if (min != null && max != null && (min > 0 || max > 0)) return `${min} – ${max}${u}`;
  if (max != null && max > 0) return `${max}${u}`;
  if (min != null && min > 0) return `от ${min}${u}`;
  return c.area ? c.area + u : "";
}

// Дата задачи «2026-10-15T12:00» → «15.10, 12:00»
function dueLabel(due: string): string {
  const d = new Date(due);
  if (isNaN(d.getTime())) return due || "";
  return d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

// Бюджет: «150 000 – 200 000» (валюта — отдельным мелким знаком в ячейке)
function budgetCompact(min: number | null | undefined, max: number | null | undefined): string {
  const hasMax = typeof max === "number" && max > 0;
  const hasMin = typeof min === "number" && min > 0;
  if (hasMin && hasMax) return `${min.toLocaleString("ru-RU")} – ${max.toLocaleString("ru-RU")}`;
  if (hasMax) return max.toLocaleString("ru-RU");
  if (hasMin) return `от ${min.toLocaleString("ru-RU")}`;
  return "";
}




// Статус-пилюля: мягкий фон + тёмный текст оттенка + точка 6px
const STATUS_PILLS: Record<string, { pill: string; dot: string }> = {
  "Новый Клиент": { pill: "bg-sky-50 text-sky-700", dot: "bg-sky-500" },
  "Запрос уточняется": { pill: "bg-cyan-50 text-cyan-700", dot: "bg-cyan-500" },
  "Подбор объектов": { pill: "bg-blue-50 text-blue-700", dot: "bg-blue-500" },
  "Варианты отправлены": { pill: "bg-indigo-50 text-indigo-700", dot: "bg-indigo-500" },
  "Просмотр": { pill: "bg-violet-50 text-violet-700", dot: "bg-violet-500" },
  "Переговоры": { pill: "bg-amber-50 text-amber-700", dot: "bg-amber-500" },
  "Подготовка к сделке": { pill: "bg-orange-50 text-orange-700", dot: "bg-orange-500" },
  "Сделка в процессе": { pill: "bg-yellow-50 text-yellow-700", dot: "bg-yellow-400" },
  "Сделка завершена": { pill: "bg-green-50 text-green-700", dot: "bg-green-500" },
  "Заморожен": { pill: "bg-blue-50 text-blue-700", dot: "bg-blue-300" },
  "Приостановлен": { pill: "bg-gray-100 text-gray-600", dot: "bg-gray-400" },
  "Закрыт без сделки": { pill: "bg-red-50 text-red-700", dot: "bg-red-500" },
  // легаси-статусы из данных
  "В процессе": { pill: "bg-yellow-50 text-yellow-700", dot: "bg-yellow-400" },
  "Завершено": { pill: "bg-green-50 text-green-700", dot: "bg-green-500" },
  "Отказ": { pill: "bg-red-50 text-red-700", dot: "bg-red-500" },
  "Заморожено": { pill: "bg-blue-50 text-blue-700", dot: "bg-blue-300" },
  "Подписание договора": { pill: "bg-indigo-50 text-indigo-700", dot: "bg-indigo-500" },
  "Оплата": { pill: "bg-cyan-50 text-cyan-700", dot: "bg-cyan-500" },
  "VIP Клиент": { pill: "bg-amber-50 text-amber-700", dot: "bg-amber-500" },
  "Перспективный": { pill: "bg-emerald-50 text-emerald-700", dot: "bg-emerald-500" },
  "Думает": { pill: "bg-orange-50 text-orange-700", dot: "bg-orange-500" },
  "Проблемный": { pill: "bg-rose-50 text-rose-700", dot: "bg-rose-500" },
};
const STATUS_PILL_DEFAULT = { pill: "bg-gray-100 text-gray-600", dot: "bg-gray-400" };

// Контакт остаётся видимым при горизонтальной прокрутке на широком экране.
const TH_STICKY_CLIENT = "md:left-0 md:z-20";

// Пустые значения — приглушённое «—» одного цвета во всех колонках
const EMPTY = <span className="text-gray-400">—</span>;

import { type Client, type ClientFormData } from "@/lib/client-types";


import { getInitials } from "@/lib/client-types";

const CATEGORY_LABELS: Record<string, string> = {
  arenda: "Аренда",
  prodaja: "Покупка",
};

import dynamic from "next/dynamic";

// Тяжёлые модалки — отдельными чанками: грузятся только при открытии,
// а не в бандле страницы (минус ~40% веса страницы клиентов).
const ViewClientModal = dynamic(() => import("@/components/ClientViewModal"), { ssr: false });
const ClientFormModal = dynamic(() => import("@/components/ClientFormModal"), { ssr: false });
const AssignTaskModal = dynamic(() => import("@/components/AssignTaskModal"), { ssr: false });
const CompleteDealModal = dynamic(() => import("@/components/CompleteDealModal"), { ssr: false });

// ====== MAIN CONTENT ======
// Перф: кэш списка в памяти модуля (stale-while-revalidate) — повторный вход
// на страницу рисуется мгновенно без повторной выгрузки ~3МБ, фоном данные обновляются.
// Мутации инвалидируют кэш, следующий монт тянет свежие данные.
type StatusCounts = { byType: Record<string, number>; byStatus: Record<string, number>; byStatusAll: Record<string, number> | null };
const clientsCache: Record<string, { rows: Client[]; total: number; totalAll: number | null; counts: StatusCounts }> = {};
// distincts меняются редко (новый район/ЖК) — кэшируем на сессию
const distinctsCache: Record<string, { districts: string[]; jk: string[] }> = {};

// Размер страницы серверной пагинации. Живые CRM (react-admin, atomic-crm)
// держат 25 строк на страницу; у нас строки тяжёлые (11 колонок, меню) — берём 50.
const PAGE_SIZE = 50;

type CountRecord = Record<string, number | null>;
const countCache = new WeakMap<Client, { scope: string; value: number; expires: number }>();

function useMatchCounts(source: string, clients: Client[], threshold: number, profileId?: number): CountRecord {
  const scope = [profileId, source, threshold].join(":");
  const [counts, setCounts] = useState<{ scope: string; values: CountRecord }>({ scope, values: {} });
  useEffect(() => {
    if (!clients.length) return;
    const controller = new AbortController();
    const load = async () => {
      const cached: CountRecord = {};
      const list = clients.filter(client => {
        if (client.id <= 0 || client.archived_at || !acceptsMatches(client.completed)) return false;
        const hit = countCache.get(client);
        if (!hit || hit.scope !== scope || hit.expires < Date.now()) return true;
        cached[client.id] = hit.value;
        return false;
      });
      setCounts({ scope, values: cached });
      for (let start = 0; start < list.length; start += PAGE_SIZE) {
        const page = list.slice(start, start + PAGE_SIZE);
        const query = new URLSearchParams({ source, ids: page.map(client => client.id).join(","), minScore: String(threshold) });
        let values: Record<string, number | null>;
        try {
          const response = await fetch("/api/matches?" + query, { signal: controller.signal });
          if (!response.ok) throw new Error();
          values = (await response.json()).counts;
          if (controller.signal.aborted) return;
          for (const client of page) {
            const value = values[client.id];
            if (typeof value === "number") countCache.set(client, { scope, value, expires: Date.now() + 60_000 });
          }
        } catch {
          values = Object.fromEntries(page.map(client => [client.id, null]));
        }
        if (controller.signal.aborted) return;
        setCounts(previous => ({ scope, values: { ...previous.values, ...values } }));
      }
    };
    const timer = setTimeout(load, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [source, clients, threshold, scope]);
  return counts.scope === scope ? counts.values : {};
}

export default function ClientCategoryContent({ category, propertyType, onBack }: { category: "arenda" | "prodaja"; propertyType?: RentCategory; onBack?: () => void }) {
  const { currentProfile, allProfiles } = useProfile();
  const isAdmin = currentProfile?.role === "admin";
  const [clients, setClients] = useState<Client[]>([]);
  const { threshold } = useMatchPreferences(currentProfile?.id);
  const matchCounts = useMatchCounts("clients_" + category, clients, threshold, currentProfile?.id);
  const currentProfileId = currentProfile?.id;
  const cacheScope = [category, currentProfile?.id, currentProfile?.role].join(":");
  const [matchClientId, setMatchClientId] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [editClient, setEditClient] = useState<Client | null>(null);
  const [viewClient, setViewClient] = useState<Client | null>(null);
  const [assignClient, setAssignClient] = useState<Client | null>(null);
  const [completeClient, setCompleteClient] = useState<Client | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);

  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Глубокая ссылка из уведомления: ?view=<id> открывает карточку клиента.
  // Строки может не быть на загруженной странице — тогда тянем карточку напрямую.
  const viewParam = searchParams.get("view");
  const [lastViewParam, setLastViewParam] = useState<string | null>(null);
  const { record: linkedClient, error: linkError } = useLinkedRecord<Client>(
    viewParam ? "/api/clients/" + category + "/" + encodeURIComponent(viewParam) : null,
    clients.find(client => String(client.id) === viewParam),
  );
  if (viewParam && viewParam !== lastViewParam && linkedClient) {
    setLastViewParam(viewParam);
    setViewClient(linkedClient);
  } else if (!viewParam && lastViewParam) {
    setLastViewParam(null);
    setViewClient(null);
  }

  const closeViewClient = useCallback(() => {
    setMatchClientId(null);
    setViewClient(null);
    const params = new URLSearchParams(searchParams.toString());
    if (params.has("view")) {
      params.delete("view");
      const qs = params.toString();
      window.history.replaceState(null, "", pathname + (qs ? "?" + qs : ""));
    }
  }, [searchParams, pathname]);

  const listKey = category + "." + (propertyType ?? "all") + ".";
  const scrollRef = useListScroll(listKey + "scroll", !loading);
  const [lastDepth, setLastDepth] = useListState(listKey + "depth", PAGE_SIZE);
  const depth = useRef(lastDepth);
  const lastQuery = useRef<string | null>(null);
  // Filter state
  const [searchQuery, setSearchQuery] = useListState(listKey + "searchQuery", "");
  const [filterName, setFilterName] = useListState(listKey + "filterName", "");
  const [filterCompleted, setFilterCompleted] = useListState(listKey + "filterCompleted", "");
  const [showArchive, setShowArchive] = useListState(listKey + "showArchive", false);
  const [filterDistrict, setFilterDistrict] = useListState(listKey + "filterDistrict", "");
  const [filterBroker, setFilterBroker] = useListState(listKey + "filterBroker", "");
  const [filterRooms, setFilterRooms] = useListState(listKey + "filterRooms", "");
  const [filterJk, setFilterJk] = useListState(listKey + "filterJk", "");
  const [filterAddress, setFilterAddress] = useListState(listKey + "filterAddress", "");
  const [filterAreaMin, setFilterAreaMin] = useListState(listKey + "filterAreaMin", "");
  const [filterAreaMax, setFilterAreaMax] = useListState(listKey + "filterAreaMax", "");
  const [filterAmountMin, setFilterAmountMin] = useListState(listKey + "filterAmountMin", "");
  const [filterAmountMax, setFilterAmountMax] = useListState(listKey + "filterAmountMax", "");
  const [budgetInput, setBudgetInput] = useListState(listKey + "budgetInput", "");
  const [filterDateFrom, setFilterDateFrom] = useListState(listKey + "filterDateFrom", "");
  const [filterDateTo, setFilterDateTo] = useListState(listKey + "filterDateTo", "");
  const [showFilters, setShowFilters] = useListState(listKey + "showFilters", false);
  const [dateOrder, setDateOrder] = useListState<"created" | "desc" | "asc">(listKey + "dateOrder", "created");

  // Режим удаления
  const [deleteMode, setDeleteMode] = useState(false);
  const [selection, setSelectedIds] = useState<Set<number>>(new Set());
  const [undoArchive, setUndoArchive] = useState<{ ids: number[]; archivedAt: string } | null>(null);
  const [restoredCount, setRestoredCount] = useState(0);
  const [revision, setRevision] = useState(0);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [permanentTarget, setPermanentTarget] = useState<Client | null>(null);
  const [singleDelete, setSingleDelete] = useState<Client | null>(null);
  const [deleting, setDeleting] = useState(false);
  const dragRef = useRef(false);

  const hasAdvancedFilters = filterName || filterDistrict || filterBroker || filterRooms || filterJk || filterAddress || filterAreaMin || filterAreaMax || filterAmountMin || filterAmountMax || filterDateFrom || filterDateTo;
  const hasActiveFilters = hasAdvancedFilters || budgetInput || filterCompleted || showArchive || searchQuery || dateOrder !== "created";
  const sortByDate = () => setDateOrder(previous => previous === "desc" ? "asc" : previous === "asc" ? "created" : "desc");

  const resetAllFilters = () => {
    setShowArchive(false);
    setDateOrder("created");
    setFilterName("");
    setFilterCompleted("");
    setFilterDistrict("");
    setFilterBroker("");
    setFilterRooms("");
    setFilterJk("");
    setFilterAddress("");
    setFilterAreaMin("");
    setFilterAreaMax("");
    setFilterAmountMin("");
    setFilterAmountMax("");
    setBudgetInput("");
    setFilterDateFrom("");
    setFilterDateTo("");
    setSearchQuery("");
  };

  // Одно поле бюджета: "1500" → ровно 1500, "1000-1500" → диапазон от и до
  const onBudgetChange = (text: string) => {
    setBudgetInput(text);
    const t = text.trim();
    if (!t.includes("-")) {
      const v = t.replace(/[^\d]/g, "");
      setFilterAmountMin(v);
      setFilterAmountMax(v);
      return;
    }
    const parts = t.split("-");
    const min = (parts[0] || "").replace(/[^\d]/g, "");
    const max = (parts[1] || "").replace(/[^\d]/g, "");
    if (!min || !max) {
      setFilterAmountMin("");
      setFilterAmountMax("");
      return;
    }
    setFilterAmountMin(min);
    setFilterAmountMax(max);
  };

  useEffect(() => {
    const up = () => { dragRef.current = false; };
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    window.addEventListener("blur", up);
    return () => {
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      window.removeEventListener("blur", up);
    };
  }, []);

  const toggleSelect = useCallback((id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleRowContextMenu = (e: React.MouseEvent, id: number) => {
    if (!deleteMode) return;
    e.preventDefault();
    if ("pointerType" in e.nativeEvent && e.nativeEvent.pointerType !== "mouse") return;
    toggleSelect(id);
  };

  const handleRowPointerDown = (e: React.PointerEvent, id: number) => {
    if (!deleteMode || e.button !== 0 || e.pointerType !== "mouse") return;
    e.preventDefault();
    dragRef.current = true;
    toggleSelect(id);
  };

  const handleRowPointerEnter = (id: number) => {
    if (!deleteMode || !dragRef.current) return;
    toggleSelect(id);
  };

  const exitDeleteMode = () => {
    dragRef.current = false;
    setDeleteMode(false);
    setSelectedIds(new Set());
  };

  // Опции фильтров на всю категорию — с distincts-endpoint (а не из загруженной страницы)
  const [uniqueDistricts, setUniqueDistricts] = useState<string[]>([]);
  const [uniqueJk, setUniqueJk] = useState<string[]>([]);
  const brokerNames = useMemo(() => allProfiles.map(p => profileName(p)).filter(Boolean).sort(), [allProfiles]);

  // Количество строк после всех фильтров, включая статус.
  const [totalCount, setTotalCount] = useState(0);
  const [totalAll, setTotalAll] = useState<number | null>(null);
  const [statusCounts, setStatusCounts] = useState<StatusCounts>({ byType: {}, byStatus: {}, byStatusAll: null });
  const [loadingMore, setLoadingMore] = useState(false);
  // Есть ли ещё страницы: страница короче PAGE_SIZE = конец выборки.
  // Надёжнее сравнения с total (в нём и завершённые, которых activeOnly не отдаёт).
  const [hasMore, setHasMore] = useState(true);

  // types= для сервера — те же значения, которыми раньше фильтровался список типов
  const typesParam = useMemo(() => {
    if (!propertyType) return "";
    const label = RENT_TYPE_SINGULAR[propertyType];
    if (label === "Земля") return "Земля,Дома,Дом";
    if (label === "Помещение") return "Помещение,Помещения";
    return "Квартира,Квартиры";
  }, [propertyType]);

  const isDefaultView = dateOrder === "created" && !showArchive && !searchQuery.trim() && !filterName.trim() && !filterCompleted && !filterDistrict && !filterBroker && !filterRooms.trim() && !filterJk && !filterAddress.trim() && !filterAreaMin.trim() && !filterAreaMax.trim() && !filterAmountMin.trim() && !filterAmountMax.trim() && !filterDateFrom.trim() && !filterDateTo.trim();

  const buildListParams = useCallback((offset: number) => {
    const p = new URLSearchParams();
    p.set("limit", String(PAGE_SIZE));
    p.set("offset", String(offset));
    p.set("dateOrder", dateOrder);
    if (typesParam) p.set("types", typesParam);
    if (filterCompleted) p.set("completed", filterCompleted);
    if (showArchive) p.set("archiveOnly", "1");
    if (searchQuery.trim()) p.set("search", searchQuery.trim());
    if (filterName.trim()) p.set("name", filterName.trim());
    if (filterDistrict) p.set("district", filterDistrict);
    if (filterBroker) p.set("broker", filterBroker);
    if (filterRooms.trim()) p.set("rooms", filterRooms.trim());
    if (filterJk) p.set("jk", filterJk);
    if (filterAddress.trim()) p.set("address", filterAddress.trim());
    if (filterAreaMin.trim()) p.set("areaMin", filterAreaMin.trim());
    if (filterAreaMax.trim()) p.set("areaMax", filterAreaMax.trim());
    if (filterAmountMin.trim()) p.set("amountMin", filterAmountMin.trim());
    if (filterAmountMax.trim()) p.set("amountMax", filterAmountMax.trim());
    if (filterDateFrom.trim()) p.set("dateFrom", filterDateFrom.trim());
    if (filterDateTo.trim()) p.set("dateTo", filterDateTo.trim());
    return p;
  }, [typesParam, filterCompleted, showArchive, searchQuery, filterName, filterDistrict, filterBroker, filterRooms, filterJk, filterAddress, filterAreaMin, filterAreaMax, filterAmountMin, filterAmountMax, filterDateFrom, filterDateTo, dateOrder]);

  const queryScope = cacheScope + ":" + buildListParams(0).toString();
  const [loadedScope, setLoadedScope] = useState("");
  const [selectionScope, setSelectionScope] = useState(queryScope);
  if (selectionScope !== queryScope) {
    setSelectionScope(queryScope);
    setSelectedIds(new Set());
    setConfirmDelete(false);
    setSingleDelete(null);
    setPermanentTarget(null);
  }
  const currentList = loadedScope === queryScope;
  const selectedIds = new Set(currentList && !showArchive
    ? clients.filter(c => !c.archived_at && selection.has(c.id)).map(c => c.id)
    : []);

  // Одна загрузка на всё: строки + тотал + разбивки приходят одним RPC.
  // keepPreviousData (как у react-query в живых CRM): при смене фильтра старые
  // строки остаются на экране, скелетон — только на холодном монте без данных.
  // Устаревшие запросы отменяем через AbortController, чтобы поздний ответ
  // не затёр свежий (гонка при быстрой печати).
  const listAbort = useRef<AbortController | null>(null);
  const clientsRef = useRef<Client[]>([]);
  useEffect(() => {
    clientsRef.current = clients;
  }, [clients]);

  const loadAll = useCallback(async (reset: boolean, offset: number) => {
    listAbort.current?.abort();
    const ctl = new AbortController();
    listAbort.current = ctl;
    const params = buildListParams(offset);
    const queryKey = buildListParams(0).toString();
    if (lastQuery.current !== null && lastQuery.current !== queryKey) depth.current = PAGE_SIZE;
    lastQuery.current = queryKey;
    const limit = reset ? depth.current : PAGE_SIZE;
    params.set("limit", String(limit));
    const cacheKey = cacheScope + ":" + typesParam;
    const hadRows = clientsRef.current.length > 0;
    if (reset) {
      const cached = !hadRows && isDefaultView && currentProfileId ? clientsCache[cacheKey] : undefined;
      if (cached && limit === PAGE_SIZE) {
        setLoadedScope(queryScope);
        setClients(cached.rows);
        setTotalCount(cached.total);
        setTotalAll(cached.totalAll);
        setStatusCounts(cached.counts);
        setLoading(false);
        setHasMore(cached.rows.length >= PAGE_SIZE);
      } else if (!hadRows) {
        setLoading(true);
      }
      setHasMore(true);
      setError(null);
      if (hadRows) setLoading(true);
      // Новый сброс перебивает зависшую догрузку: устаревший «Показать ещё» уже
      // прерван AbortController выше, а его finally выходит по неактуальному
      // контроллеру, не сбрасывая флаг — иначе кнопка навсегда бы осталась
      // disabled с «Загрузка…».
      setLoadingMore(false);
    } else {
      setLoadingMore(true);
    }
    try {
      const res = await fetch("/api/clients/" + category + "?" + params.toString(), { signal: ctl.signal });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Ошибка загрузки");
      if (ctl.signal.aborted) return;
      const rows: Client[] = Array.isArray(data) ? data : data.rows || [];
      // Legacy-массив (на случай отката API): режем страницу на клиенте
      const page = Array.isArray(data) ? rows.slice(offset, offset + limit) : rows;
      // Restore up to the API's maximum page size on return to this category.
      depth.current = Math.min(500, Math.max(PAGE_SIZE, Math.ceil((offset + page.length) / PAGE_SIZE) * PAGE_SIZE));
      setLastDepth(depth.current);
      const total: number = Array.isArray(data) ? data.length : data.total || 0;
      const counts: StatusCounts = Array.isArray(data)
        ? { byType: {}, byStatus: {}, byStatusAll: null }
        : { byType: data.byType || {}, byStatus: data.byStatus || {}, byStatusAll: data.byStatusAll ?? null };
      if (reset) {
        const fetchedTotalAll: number | null = Array.isArray(data) ? null : (data.totalAll ?? null);
        setClients(page);
        setLoadedScope(queryScope);
        setSelectedIds(previous => {
          if (!previous.size) return previous;
          return new Set(page.filter(row => previous.has(row.id)).map(row => row.id));
        });
        setTotalCount(total);
        setTotalAll(fetchedTotalAll);
        setStatusCounts(counts);
        // Страница короче PAGE_SIZE — конец выборки; не ждать повторного клика
        // «Показать ещё», чтобы поймать пустую вторую страницу.
        setHasMore(page.length >= limit);
        if (isDefaultView && currentProfileId && !Array.isArray(data)) clientsCache[cacheKey] = { rows: page.slice(0, PAGE_SIZE), total, totalAll: fetchedTotalAll, counts };
      } else {
        setClients(prev => {
          const seen = new Set(prev.map(row => row.id));
          return [...prev, ...page.filter(row => !seen.has(row.id))];
        });
        if (page.length < PAGE_SIZE) setHasMore(false);
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      if (!ctl.signal.aborted) setError(err instanceof Error ? err.message : "Ошибка загрузки");
    } finally {
      if (listAbort.current !== ctl || ctl.signal.aborted) return;
      listAbort.current = null;
      if (reset) setLoading(false);
      else setLoadingMore(false);
    }
  }, [category, typesParam, isDefaultView, buildListParams, cacheScope, currentProfileId, setLastDepth, queryScope]);

  const loadDistincts = useCallback(async (signal: AbortSignal) => {
    if (!currentProfileId) return;
    const cached = distinctsCache[cacheScope];
    if (cached) {
      setUniqueDistricts(cached.districts);
      setUniqueJk(cached.jk);
      return;
    }
    try {
      const res = await fetch("/api/clients/" + category + "?distincts=1", { signal });
      const data = await res.json();
      if (res.ok && !signal.aborted) {
        const districts = Array.isArray(data.districts) ? data.districts : [];
        const jk = Array.isArray(data.jk) ? data.jk : [];
        setUniqueDistricts(districts);
        setUniqueJk(jk);
        distinctsCache[cacheScope] = { districts, jk };
      }
    } catch {
      // опции фильтров не должны ронять список
    }
  }, [category, cacheScope, currentProfileId]);

  // Мутации инвалидируют кэш — следующий монт тянет свежие данные с сервера
  const invalidateClientsCache = useCallback(() => {
    Object.keys(clientsCache).forEach(k => {
      if (k.startsWith(category + ":")) delete clientsCache[k];
    });
    delete distinctsCache[cacheScope];
  }, [category, cacheScope]);

  useEffect(() => {
    const refresh = () => { invalidateClientsCache(); void loadAll(true, 0); };
    const resume = () => {
      if (!document.hidden && clientsRef.current.length <= 500 && !listAbort.current) refresh();
    };
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("crm-task-created", refresh);
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("crm-task-created", refresh);
    };
  }, [invalidateClientsCache, loadAll]);

  // Опции фильтров Район/ЖК, пока список грузится (отдельный запрос, кэш на категорию)
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => void loadDistincts(controller.signal), 0);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [loadDistincts]);

  // Один запрос при входе и смене селектов, задержка только для свободного ввода.
  const textFilters = JSON.stringify([searchQuery, filterName, filterAddress, filterAreaMin, filterAreaMax,
    filterAmountMin, filterAmountMax, filterDateFrom, filterDateTo]);
  const lastTextFilters = useRef(textFilters);
  useEffect(() => {
    dragRef.current = false;
    const delay = lastTextFilters.current === textFilters ? 0 : 350;
    lastTextFilters.current = textFilters;
    const timer = setTimeout(() => void loadAll(true, 0), delay);
    return () => { clearTimeout(timer); listAbort.current?.abort(); };
  }, [loadAll, textFilters, revision]);

  const loadMore = useCallback(() => {
    loadAll(false, clients.length);
  }, [loadAll, clients.length]);

  // Фильтрация — на сервере; здесь только серверные итоги для пилюль.
  // ТЗ §7: по умолчанию только активные; завершённые — через пилюлю «Сделка завершена»
  const statusOptions = [...CLIENT_FUNNEL_STATUSES, "Без статуса"];
  const statusFacet: Record<string, number> = {};
  for (const [status, count] of Object.entries(statusCounts.byStatusAll ?? statusCounts.byType)) {
    const active = activeClientStatus(status);
    statusFacet[active] = (statusFacet[active] ?? 0) + count;
  }

  const defaultCount = !filterCompleted ? totalCount : Math.max(0,
    (totalAll ?? totalCount) - (showArchive ? 0 : (statusFacet[DEAL_DONE_STATUS] ?? 0) + (statusFacet[CLOSED_LOST_STATUS] ?? 0))
  );
  const defaultLabel = showArchive ? "Все статусы" : "Без закрытых";

  const saveClient = async (data: ClientFormData, id?: number) => {
    setSaveError(null);
    const res = await fetch("/api/clients/" + category + (id ? "/" + id : ""), {
      method: id ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
    });
    const saved = await res.json();
    if (!res.ok) throw new Error(saved.error || "Ошибка сохранения");
    if (!id && data.completed === DEAL_DONE_STATUS) setCompleteClient(saved);
    setClients(rows => id ? rows.map(c => c.id === id ? saved : c) : [saved, ...rows.filter(c => c.id !== saved.id)]);
    invalidateClientsCache();
    void loadAll(true, 0);
  };

  const removePermanently = async () => {
    if (!permanentTarget || deleting) return;
    const id = permanentTarget.id;
    setDeleting(true);
    setSaveError(null);
    try {
      const res = await fetch("/api/clients/" + category + "/" + id + "?mode=permanent", { method: "DELETE" });
      const result = await res.json();
      if (!res.ok || Number(result.deleted) !== id) throw new Error(result.error || "Не удалось удалить клиента");
      invalidateClientsCache();
      setClients(rows => rows.filter(row => row.id !== id));
      void loadAll(true, 0);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Не удалось удалить клиента");
    } finally {
      setDeleting(false);
      setPermanentTarget(null);
    }
  };

  const changeArchive = async (ids: number[], archivedAt?: string) => {
    if (!ids.length || deleting) return;
    setRestoredCount(0);
    setDeleting(true);
    setSaveError(null);
    setConfirmDelete(false);
    exitDeleteMode();
    try {
      const res = await fetch("/api/clients/" + category, {
        method: archivedAt ? "PATCH" : "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(archivedAt ? { action: "restore", ids, archivedAt } : { ids }),
      });
      const result = await res.json();
      if (!res.ok) throw new Error(result.error || "Не удалось изменить архив");
      if (archivedAt) {
        setUndoArchive(previous => previous?.archivedAt === archivedAt ? null : previous);
        setRestoredCount(result.restored);
        if (result.restored !== ids.length) setSaveError("Часть карточек уже изменилась. Список обновлён.");
      } else {
        setUndoArchive(result.ids?.length ? { ids: result.ids, archivedAt: result.archivedAt } : null);
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Не удалось изменить архив");
    } finally {
      invalidateClientsCache();
      setRevision(value => value + 1);
      setDeleting(false);
    }
  };

  const allVisibleSelected = clients.length > 0 && clients.every(c => selectedIds.has(c.id));
  const handleSelectAll = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allVisibleSelected) clients.forEach(c => next.delete(c.id));
      else clients.forEach(c => next.add(c.id));
      return next;
    });
  };

  const categoryLabel = CATEGORY_LABELS[category] || category;

  const isHouses = propertyType === "houses";
  // Комнаты: показываем в разделе «Квартиры» (в остальных убраны по просьбе)
  const showRoomsCol = propertyType === "apartments";
  const chips: [string, string, () => void][] = [
    ["Поиск", searchQuery, () => setSearchQuery("")],
    ["Имя", filterName, () => setFilterName("")],
    ["Статус", filterCompleted, () => setFilterCompleted("")],
    ["Район", filterDistrict, () => setFilterDistrict("")],
    ["ЖК", filterJk, () => setFilterJk("")],
    ["Адрес", filterAddress, () => setFilterAddress("")],
    ["Брокер", filterBroker, () => setFilterBroker("")],
    ["Комнат", filterRooms, () => setFilterRooms("")],
    ["Площадь от", filterAreaMin, () => setFilterAreaMin("")],
    ["Площадь до", filterAreaMax, () => setFilterAreaMax("")],
    ["Бюджет", budgetInput, () => onBudgetChange("")],
    ["С", filterDateFrom, () => setFilterDateFrom("")],
    ["По", filterDateTo, () => setFilterDateTo("")],
    ["Дата", dateOrder === "created" ? "" : dateOrder === "asc" ? "сначала старые" : "сначала новые", () => setDateOrder("created")],
  ];

  return (
    <div>
      {restoredCount > 0 && (
        <div role="status" className="mb-3 flex items-center gap-3 rounded-lg border bg-card px-3 py-2 text-sm">
          Восстановлено из архива · {restoredCount}. Статусы сохранены.
          <button className="ml-auto" aria-label="Закрыть уведомление" onClick={() => setRestoredCount(0)}><X className="size-4" /></button>
        </div>
      )}
      {undoArchive && isAdmin && (
        <div role="status" className="mb-3 flex flex-wrap items-center gap-3 rounded-lg border bg-card px-3 py-2 text-sm">
          Перенесено в архив · {undoArchive.ids.length}
          <button className="font-medium text-blue-600" disabled={deleting} onClick={() => changeArchive(undoArchive.ids, undoArchive.archivedAt)}>Отменить</button>
          <button className="ml-auto" aria-label="Закрыть уведомление" onClick={() => setUndoArchive(null)}><X className="size-4" /></button>
        </div>
      )}
      {saveError && (
        <div className="mb-4 flex items-center justify-between gap-3 bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">
          <span role="alert">{saveError}</span>
          <button onClick={() => setSaveError(null)} className="text-red-500 hover:text-red-700 shrink-0"><X className="w-4 h-4" /></button>
        </div>
      )}
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          {onBack && (
            <button onClick={onBack} className="inline-flex items-center gap-1.5 text-sm mb-2 rounded-md text-gray-500 hover:text-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500 transition-colors">
              <ArrowLeft className="w-4 h-4" />Назад к категориям
            </button>
          )}
          <h1 className="text-2xl font-semibold tracking-tight text-gray-900">{showArchive ? "Архив клиентов" : "Клиенты"} · {categoryLabel}{propertyType ? " · " + getRentCategoryLabel(propertyType, category) : ""}</h1>
        </div>
        {!showArchive && <Button variant="blue" className="gap-2" onClick={() => setShowAdd(true)}>
          <UserPlus className="w-4 h-4" />Добавить клиента
        </Button>}
      </div>

      {/* Search + Filters bar */}
      <div className="crm-toolbar mb-3">
        <div className="relative min-w-0 basis-full sm:basis-0 sm:flex-1">
          <Input
            aria-label="Поиск клиентов"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Поиск по имени, телефону, району, брокеру..."
            className="pl-10 h-9 text-sm bg-white"
          />
          <Search aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="Фильтр по статусу клиента" className={"flex h-9 min-w-0 max-w-full items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 " + (filterCompleted ? "border-blue-200 bg-blue-50 text-blue-700" : "border-gray-200 bg-card text-gray-700 hover:bg-gray-50")}>
            {filterCompleted && <span aria-hidden="true" className={"size-2 shrink-0 rounded-full " + (STATUS_PILLS[filterCompleted] || STATUS_PILL_DEFAULT).dot} />}
            <span className="max-w-[11rem] truncate">{filterCompleted || defaultLabel}</span>
            <span className="shrink-0 rounded-md bg-gray-100 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-gray-700">{totalCount}</span>
            <ChevronDown className="size-3.5 shrink-0 text-gray-500" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72 max-w-[calc(100vw-1.5rem)] max-h-[min(28rem,70dvh)] overflow-y-auto">
            <DropdownMenuItem onClick={() => setFilterCompleted("")} className={filterCompleted === "" ? "bg-blue-50 text-blue-700 font-medium" : ""}>
              <span className="w-4 shrink-0">{filterCompleted === "" && <Check className="size-4" />}</span>
              <span className="flex-1">{defaultLabel}</span>
              <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs font-semibold tabular-nums text-gray-700">{defaultCount}</span>
            </DropdownMenuItem>
            {statusOptions.map(status => (
              <DropdownMenuItem key={status} onClick={() => setFilterCompleted(status === filterCompleted ? "" : status)} className={status === filterCompleted ? "bg-blue-50 text-blue-700 font-medium" : ""}>
                <span aria-hidden="true" className="grid w-4 shrink-0 place-items-center">
                  {status === filterCompleted ? <Check className="size-4" /> : <span className={"size-2 rounded-full " + (STATUS_PILLS[status] || STATUS_PILL_DEFAULT).dot} />}
                </span>
                <span className="min-w-0 flex-1 break-words">{status}</span>
                <span className="shrink-0 rounded-md bg-gray-100 px-2 py-0.5 text-xs font-semibold tabular-nums text-gray-700">{statusFacet[status === "Без статуса" ? "" : status] ?? 0}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant={showFilters || hasAdvancedFilters ? "blue" : "outline"}
          aria-expanded={showFilters}
          onClick={() => setShowFilters(!showFilters)}
          className="gap-1.5"
        >
          <Filter className="w-4 h-4" />
          Фильтры
          {hasAdvancedFilters && <span className="ml-1 w-2 h-2 rounded-full bg-current" aria-label="Есть активные фильтры" />}
        </Button>
        <Button variant={showArchive ? "blue" : "outline"} aria-pressed={showArchive}
          onClick={() => { exitDeleteMode(); setFilterCompleted(""); setShowArchive(value => !value); }}>{showArchive ? "К списку клиентов" : "Архив"}</Button>
        {isAdmin && !showArchive && !deleteMode ? (
          <Button variant="outline" disabled={!currentList || deleting || !clients.length} onClick={() => { setDeleteMode(true); setSelectedIds(new Set()); }} className="gap-1.5 text-gray-600 hover:text-red-700">
            <Archive className="w-4 h-4" />Архивировать
          </Button>
        ) : isAdmin && deleteMode ? (
          <>
            <Button variant="destructive" onClick={() => setConfirmDelete(true)} disabled={selectedIds.size === 0 || deleting || loading || selectedIds.size > 500} className="gap-1">
              {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              В архив ({selectedIds.size})
            </Button>
            <Button variant="ghost" onClick={exitDeleteMode} className="gap-1 text-gray-500">
              <X className="w-4 h-4" />Отмена
            </Button>
          </>
        ) : null}
      </div>

      {hasActiveFilters && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          {chips.map(([title, value, clear]) => value && (
            <button type="button" key={title} className="flex min-w-0 max-w-full items-center gap-1 rounded-md border bg-card px-2 py-1 text-gray-700 hover:text-blue-600"
              onClick={clear} aria-label={`Снять фильтр «${title} ${value}»`}>
              <span className="truncate">{title} · {value}</span><X className="size-3 shrink-0" />
            </button>
          ))}
          <button type="button" className="px-1 py-1 text-blue-600" onClick={resetAllFilters}>Сбросить всё</button>
        </div>
      )}
      {deleteMode && (
        <div className="mb-4 flex items-center gap-2 text-xs text-gray-500 bg-blue-50/60 border border-blue-100 rounded-lg px-3 py-2">
          <CheckSquare className="w-4 h-4 text-blue-500 shrink-0" />
          {selectedIds.size > 500 ? "Выберите до 500 клиентов за один раз." : "Отметьте клиентов и нажмите «В архив»."}
          <button className="ml-auto text-blue-600 md:hidden" disabled={!currentList || loading} onClick={handleSelectAll}>{allVisibleSelected ? "Снять выделение" : "Выбрать всех"}</button>
        </div>
      )}

      {/* Filter panel */}
      {showFilters && (
        <div className="mb-4 p-4 bg-white rounded-xl border shadow-sm space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Клиент</label>
              <Input value={filterName} onChange={e => setFilterName(e.target.value)} placeholder="Имя" className="h-9 text-sm bg-white" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Район</label>
              <Combobox value={filterDistrict} onChange={setFilterDistrict} options={uniqueDistricts} placeholder="Любой" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Комнат</label>
              <RoomCountSelect value={filterRooms} onChange={setFilterRooms} />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Площадь, м²</label>
              <div className="flex items-center gap-2">
                <Input value={filterAreaMin} onChange={e => setFilterAreaMin(e.target.value)} placeholder="От" type="number" className="h-9 w-full text-sm" />
                <span className="text-xs text-gray-400">—</span>
                <Input value={filterAreaMax} onChange={e => setFilterAreaMax(e.target.value)} placeholder="До" type="number" className="h-9 w-full text-sm" />
              </div>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Адрес</label>
              <Input value={filterAddress} onChange={e => setFilterAddress(e.target.value)} placeholder="Улица, дом" className="h-9 text-sm bg-white" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Жилой комплекс</label>
              <Combobox value={filterJk} onChange={setFilterJk} options={uniqueJk} placeholder="Любой" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Брокер</label>
              <Combobox value={filterBroker} onChange={setFilterBroker} options={brokerNames} placeholder={brokerNames.length ? "Любой" : "Нет сотрудников"} />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Бюджет, ₸</label>
              <Input value={budgetInput} onChange={e => onBudgetChange(e.target.value)} placeholder="Например: 1000-1500" className="text-sm h-9" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Дата обращения</label>
              <div className="flex items-center gap-2">
                <DatePicker aria-label="Дата обращения от" value={filterDateFrom} onChange={setFilterDateFrom} placeholder="От" />
                <span className="text-xs text-gray-400">—</span>
                <DatePicker aria-label="Дата обращения до" value={filterDateTo} onChange={setFilterDateTo} placeholder="До" />
              </div>
            </div>
          </div>

        </div>
      )}

      {/* Loading / Error — скелетон только на холодном монте; при смене
          фильтра старые строки остаются (keepPreviousData), сверху — «Обновление…» */}
      {loading && (clients.length === 0 || !currentList && clients.some(c => !!c.archived_at !== showArchive)) && (
        <div className="bg-white rounded-xl shadow-sm border p-12 text-center">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-gray-400" />
          <p className="text-gray-500 mt-2">Загрузка из Supabase...</p>
        </div>
      )}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 mb-4 text-sm text-red-700">
          Ошибка: {error}
          <button onClick={() => { setLoading(true); setError(null); loadAll(true, 0); }} className="ml-3 underline text-red-600 hover:text-red-800">Повторить</button>
        </div>
      )}

      {/* Clients table */}
      {(currentList || (clients.length > 0 && !error && clients.every(c => !!c.archived_at === showArchive))) && (
        <TableFrame scrollRef={scrollRef} footer={
            <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-card px-4 py-3 text-xs text-gray-600 rounded-b-xl">
            <span>
              Показано: {clients.length} из {totalCount}
              {loading && clients.length > 0 && <span className="ml-2 text-blue-500">Обновление…</span>}
            </span>
            <div className="flex items-center gap-3">
              {hasMore && clients.length < totalCount && (
                <button
                  onClick={loadMore}
                  disabled={loadingMore || loading || !currentList}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-blue-600 border border-blue-200 bg-blue-50 hover:bg-blue-100 transition-colors disabled:opacity-50"
                >
                  {loadingMore ? "Загрузка…" : `Показать ещё (${totalCount - clients.length})`}
                </button>
              )}
            </div>
          </div>
          }>
          <DataTable inert={!currentList} aria-busy={loading || !currentList}
            className="table-fixed max-md:block md:min-w-[1130px] text-left [&_thead_th]:normal-case [&_thead_th]:text-xs [&_thead_th]:tracking-normal">
            <colgroup className="max-md:hidden">
              <col className="w-[22%]" />
              <col className="w-[19%]" />
              <col className="w-[11%]" />
              <col className="w-24" />
              <col className="w-[14%]" />
              <col className="w-[17%]" />
              <col className="w-[13%]" />
              <col className="w-12" />
            </colgroup>
            <thead className="max-md:hidden">
              <tr>
                <th scope="col" className={TH_STICKY_CLIENT}>Клиент</th>
                <th scope="col">Запрос</th>
                <th scope="col">Бюджет, ₸</th>
                <th scope="col" title={"Совпадения от " + threshold + "%"}>Подбор</th>
                <th scope="col">Статус</th>
                <th scope="col">Следующее действие</th>
                <th scope="col" aria-sort={dateOrder === "created" ? "none" : dateOrder === "desc" ? "descending" : "ascending"}><span>Брокер / </span><button type="button" className="inline-flex items-center gap-1 hover:text-blue-600" onClick={sortByDate}>Дата обращения <span aria-hidden="true">{dateOrder === "asc" ? "↑" : dateOrder === "desc" ? "↓" : "↕"}</span></button></th>
                <th scope="col" aria-label="Действия" className="text-center">
                  {deleteMode && (
                    <button onClick={handleSelectAll} className="text-gray-600 hover:text-blue-600 transition-colors" aria-label={allVisibleSelected ? "Снять выделение" : "Выделить все"} title={allVisibleSelected ? "Снять выделение" : "Выделить все"}>
                      {allVisibleSelected ? <CheckSquare className="w-4 h-4 text-blue-600" /> : <Square className="w-4 h-4" />}
                    </button>
                  )}
                </th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {clients.length === 0 && (
                <tr className="max-md:block">
                  <td colSpan={8} className="max-md:block px-6 py-16 text-center text-gray-400">
                    <p className="text-lg">{showArchive ? "В архиве нет подходящих клиентов" : "Нет клиентов"}</p>
                    <p className="text-sm mt-1">{hasActiveFilters || searchQuery ? "Попробуйте изменить фильтры или поисковый запрос" : "Нажмите «Добавить клиента»"}</p>
                    {(hasActiveFilters || searchQuery) && (
                      <button onClick={resetAllFilters} className="mt-2 text-blue-500 hover:text-blue-600 text-sm">Сбросить фильтры</button>
                    )}
                  </td>
                </tr>
              )}
              {clients.map(c => (
                <tr
                  key={c.id}
                  onContextMenu={e => handleRowContextMenu(e, c.id)}
                  onPointerDown={e => handleRowPointerDown(e, c.id)}
                  onPointerEnter={() => handleRowPointerEnter(c.id)}
                  onClick={() => { if (!deleteMode) setViewClient(c); }}
                  className={
                    // Без transition-colors: строка и sticky-колонки подсвечиваются
                    // в одном кадре; с плавным переходом они «разъезжались» на два блока
                    "cursor-pointer border-b border-gray-100 group max-md:grid max-md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.75rem] max-md:items-center max-md:py-2 max-md:[&>td]:min-w-0 max-md:[&>td]:px-2 max-md:[&>td]:py-1 " +
                    (selectedIds.has(c.id) ? "bg-red-50 hover:bg-red-100 " : "hover:bg-gray-50 ")
                  }
                >
                  <td className={"max-md:col-span-2 md:sticky md:left-0 md:z-[5] md:border-r md:border-gray-100 " + (selectedIds.has(c.id) ? "bg-red-50 group-hover:bg-red-100" : "bg-card group-hover:bg-gray-50")}>
                    <div className="flex min-w-0 items-center gap-2">
                      <div className="min-w-0 flex-1 [&>div]:justify-start">
                        {deleteMode ? <TableContact name={c.name} phone={c.phone} masked={c.phone_masked} /> : (
                          <button type="button" className="block w-full min-w-0 rounded-md text-left focus-visible:ring-2 focus-visible:ring-blue-500 [&>div]:justify-start" aria-label={"Открыть клиента " + (c.name || "Без имени")} onClick={e => { e.stopPropagation(); setViewClient(c); }}>
                            <TableContact name={c.name} phone={c.phone} masked={c.phone_masked} />
                          </button>
                        )}
                      </div>
                      <div className="shrink-0" onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}>
                        <TableWhatsApp phone={c.phone} masked={c.phone_masked} />
                      </div>
                    </div>
                  </td>
                  <td>
                    <div className="min-w-0 space-y-1">
                      <p className="break-words text-sm font-medium text-gray-800 leading-snug" title={[c.district, c.jk].filter(Boolean).join(" · ")}>
                        {[c.district, c.jk].filter(Boolean).join(" · ") || "—"}
                      </p>
                      <p className="flex flex-wrap items-center gap-x-1.5 text-xs leading-snug text-gray-500">
                        {showRoomsCol && c.rooms && <span title={c.rooms}>Комнат: {c.rooms}</span>}
                        {showRoomsCol && c.rooms && areaLabel(c) && <span aria-hidden="true">·</span>}
                        {areaLabel(c) && <span title={areaLabel(c)}>{areaLabel(c)}</span>}
                        {!areaLabel(c) && !(showRoomsCol && c.rooms) && <span>—</span>}
                      </p>
                    </div>
                  </td>
                  <td className="max-md:col-span-2" onClick={e => e.stopPropagation()} title={formatBudgetRange(c.amount_min ?? null, c.amount ?? null)}>
                    {budgetCompact(c.amount_min, c.amount) ? (
                      <span className="text-sm leading-snug font-semibold tabular-nums text-gray-900 dark:text-price">{budgetCompact(c.amount_min, c.amount)} <span className="text-xs font-medium text-gray-500 dark:text-price">₸</span></span>
                    ) : EMPTY}
                  </td>
                  <td className="max-md:col-start-1 max-md:row-start-3">
                    {deleteMode || c.archived_at || !acceptsMatches(c.completed) ? EMPTY : (
                      <button type="button" className="min-w-9 rounded-md border px-2 py-1 text-xs font-medium tabular-nums text-blue-700 hover:bg-blue-50"
                        aria-label={"Подходящие объекты для " + c.name}
                        onClick={event => {
                          event.stopPropagation();
                          setMatchClientId(c.id);
                          setViewClient(c);
                        }}>
                        <span className="md:hidden">Подбор · </span>{matchCounts[c.id] === null ? "Открыть" : matchCounts[c.id] ?? "…"}
                      </button>
                    )}
                  </td>
                  <td className="max-md:col-span-2" onClick={e => e.stopPropagation()}>
                    <div className="flex flex-col items-start gap-1">
                      {c.completed ? (
                        (() => {
                          const p = STATUS_PILLS[activeClientStatus(c.completed)] || STATUS_PILL_DEFAULT;
                          return (
                            <span className={"inline-flex max-w-full items-start gap-1.5 rounded-md px-2 py-1 text-xs leading-snug font-medium " + p.pill}>
                              <span aria-hidden="true" className={"mt-[5px] size-1.5 shrink-0 rounded-full " + p.dot} />
                              <span className="break-words">{activeClientStatus(c.completed)}</span>
                            </span>
                          );
                        })()
                      ) : EMPTY}
                      {c.archived_at && <span className="text-xs text-gray-500">Архив</span>}
                    </div>
                  </td>
                  <td onClick={e => e.stopPropagation()}>
                    {c.next_action ? (
                      <div className="min-w-0 space-y-1" title={c.next_action.title + (c.next_action.due_date ? " · " + dueLabel(c.next_action.due_date) : "")}>
                        <p className="break-words text-sm leading-snug font-medium text-gray-800">{c.next_action.title}</p>
                        {c.next_action.due_date && <p className="text-xs text-gray-500 tabular-nums">{dueLabel(c.next_action.due_date)}</p>}
                      </div>
                    ) : (
                      <button type="button" onClick={() => setAssignClient(c)} className="rounded-md py-1.5 text-xs font-medium text-blue-600 hover:underline focus-visible:ring-2 focus-visible:ring-blue-500">
                        + Назначить задачу
                      </button>
                    )}
                  </td>
                  <td className="max-md:col-span-2">
                    <div className="space-y-1">
                      {c.broker ? (
                        <span className="flex items-center gap-1.5 min-w-0" title={c.broker}>
                          <span aria-hidden="true" className="size-6 rounded-full bg-gray-100 text-[9px] font-semibold text-gray-600 shrink-0 grid place-items-center">{getInitials(c.broker)}</span>
                          <span className="min-w-0 break-words text-xs font-medium text-gray-700">{c.broker}</span>
                        </span>
                      ) : EMPTY}
                      <button type="button" className="block text-left text-xs text-gray-500 tabular-nums hover:text-blue-600 hover:underline" title="Сортировать по дате обращения" onClick={event => { event.stopPropagation(); sortByDate(); }}>{c.date || "—"}</button>
                    </div>
                  </td>
                  <td className="max-md:col-start-3 max-md:row-start-1 px-1 text-center" onClick={e => e.stopPropagation()}>
                    {deleteMode ? (
                      <button
                        onPointerDown={e => e.stopPropagation()}
                        onContextMenu={e => e.stopPropagation()}
                        onClick={e => { e.stopPropagation(); toggleSelect(c.id); }}
                        aria-label={(selectedIds.has(c.id) ? "Снять выделение: " : "Выделить: ") + (c.name || "клиент")}
                        aria-pressed={selectedIds.has(c.id)}
                        className="inline-flex size-9 items-center justify-center rounded-md text-gray-500 hover:text-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500 transition-colors"
                      >
                        {selectedIds.has(c.id) ? <CheckSquare className="w-4 h-4 text-red-500" /> : <Square className="w-4 h-4" />}
                      </button>
                    ) : (
                      <DropdownMenu>
                        <DropdownMenuTrigger aria-label={"Действия с клиентом " + (c.name || "Без имени")} className="inline-flex shrink-0 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus-visible:ring-2 focus-visible:ring-blue-500 size-8">
                          <MoreHorizontal className="w-4 h-4" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52">
                          <DropdownMenuItem onClick={() => setViewClient(c)}>
                            <Eye className="w-4 h-4 mr-2" />Просмотр
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setAssignClient(c)}>
                            <ListTodo className="w-4 h-4 mr-2" />Назначить задачу
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setEditClient(c)}>
                            <Edit3 className="w-4 h-4 mr-2" />Редактировать
                          </DropdownMenuItem>
                          {isAdmin && c.archived_at && (
                            <DropdownMenuItem disabled={deleting} onClick={() => changeArchive([c.id], c.archived_at ?? undefined)}>
                              <ArrowLeft className="w-4 h-4 mr-2" />Вернуть из архива
                            </DropdownMenuItem>
                          )}
                          {isAdmin && !c.archived_at && (
                            <DropdownMenuItem onClick={() => setSingleDelete(c)}>
                              <Archive className="w-4 h-4 mr-2" />В архив
                            </DropdownMenuItem>
                          )}
                          {isAdmin && (
                            <DropdownMenuItem onClick={() => setPermanentTarget(c)} className="text-red-600 focus:text-red-700 focus:bg-red-50">
                              <Trash2 className="w-4 h-4 mr-2" />Удалить навсегда
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    )}
                  </td>
                </tr>
              ))}
              </tbody>
          </DataTable>
        </TableFrame>
      )}

      {/* Modals */}
      {showAdd && <ClientFormModal defaultType={propertyType ? (propertyType === "houses" && category === "arenda" ? "Дом" : RENT_TYPE_SINGULAR[propertyType]) : ""} category={category} onClose={() => setShowAdd(false)} onSave={data => saveClient(data)} />}
      {editClient && <ClientFormModal client={editClient} category={category} onClose={() => setEditClient(null)} onSave={data => saveClient(data, editClient.id)} />}
      {viewClient && <ViewClientModal client={viewClient} category={category} isAdmin={isAdmin} showMatches={matchClientId === viewClient.id} onClose={closeViewClient} onEdit={() => { setEditClient(viewClient); closeViewClient(); }} onAssign={() => setAssignClient(viewClient)} onComplete={() => setCompleteClient(viewClient)} />}
      {assignClient && <AssignTaskModal clientName={assignClient.name || ""} clientId={assignClient.id} clientTable={"clients_" + category} onClose={() => setAssignClient(null)} />}
      {linkError && <p role="alert" className="text-sm text-red-600">{linkError}</p>}
      {completeClient && <CompleteDealModal client={completeClient} category={category} onClose={() => setCompleteClient(null)} onDone={() => {
        setCompleteClient(null);
        setViewClient(current => current?.id === completeClient.id ? { ...current, completed: DEAL_DONE_STATUS } : current);
        loadAll(true, 0);
      }} />}

      <ConfirmDialog
        open={confirmDelete && selectedIds.size > 0}
        title="Архивация клиентов"
        message={`В архив ${selectedIds.size} ${selectedIds.size === 1 ? "клиента" : selectedIds.size < 5 ? "клиентов" : "клиентов"}?`}
        hint="Карточка и история сохранятся."
        confirmLabel="В архив"
        cancelLabel="Отмена"
        onConfirm={() => changeArchive([...selectedIds])}
        onCancel={() => setConfirmDelete(false)}
      />

      <ConfirmDialog
        open={!!permanentTarget}
        title="Удалить клиента навсегда?"
        message={"Карточка «" + (permanentTarget?.name || "Без имени") + "» и её подборка будут удалены без возможности восстановления."}
        hint="Объекты и журнал сохранятся. Клиентов со сделками или задачами можно перенести в архив."
        confirmLabel={deleting ? "Удаление…" : "Удалить навсегда"}
        onConfirm={removePermanently}
        onCancel={() => { if (!deleting) setPermanentTarget(null); }}
      />

      <ConfirmDialog
        open={!!singleDelete}
        title="Архивация клиента"
        message={`В архив «${singleDelete?.name || "без имени"}»?`}
        hint="Карточка и история сохранятся."
        confirmLabel="В архив"
        cancelLabel="Отмена"
        onConfirm={() => { const target = singleDelete; setSingleDelete(null); if (target) changeArchive([target.id]); }}
        onCancel={() => setSingleDelete(null)}
      />
    </div>
  );
}
