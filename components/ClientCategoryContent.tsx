"use client";

import { DataTable, TableFrame } from "@/components/ui/data-table";
import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { useSearchParams, usePathname } from "next/navigation";
import { useLinkedRecord } from "@/lib/use-linked-record";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { UserPlus, MoreHorizontal, Trash2, Edit3, Filter, Search, X, Eye, Check, ChevronDown, Loader2, ArrowLeft, ListTodo, Square, CheckSquare } from "lucide-react";
import { getRentCategoryLabel, type RentCategory } from "@/components/RentCategorySelector";
import Combobox from "@/components/Combobox";
import RoomCountSelect from "@/components/RoomCountSelect";
import DatePicker from "@/components/DatePicker";
import ConfirmDialog from "@/components/ConfirmDialog";
import { TableContact, TableWhatsApp } from "@/components/ui/table-people";
import { formatMoney } from "@/lib/format";
import { DEAL_DONE_STATUS, CLIENT_FUNNEL_STATUSES, activeClientStatus } from "@/lib/client-status";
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

export default function ClientCategoryContent({ category, propertyType, onBack }: { category: "arenda" | "prodaja"; propertyType?: RentCategory; onBack?: () => void }) {
  const { currentProfile, allProfiles } = useProfile();
  const isAdmin = currentProfile?.role === "admin";
  const [clients, setClients] = useState<Client[]>([]);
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
    setViewClient(null);
    const params = new URLSearchParams(searchParams.toString());
    if (params.has("view")) {
      params.delete("view");
      const qs = params.toString();
      window.history.replaceState(null, "", pathname + (qs ? "?" + qs : ""));
    }
  }, [searchParams, pathname]);

  // Filter state
  const [searchQuery, setSearchQuery] = useState("");
  const [filterName, setFilterName] = useState("");
  const [filterCompleted, setFilterCompleted] = useState("");
  const [showArchive, setShowArchive] = useState(false);
  const [filterDistrict, setFilterDistrict] = useState("");
  const [filterBroker, setFilterBroker] = useState("");
  const [filterRooms, setFilterRooms] = useState("");
  const [dateOrder, setDateOrder] = useState<"created" | "desc" | "asc">("created");
  const [filterJk, setFilterJk] = useState("");
  const [filterAddress, setFilterAddress] = useState("");
  const [filterAreaMin, setFilterAreaMin] = useState("");
  const [filterAreaMax, setFilterAreaMax] = useState("");
  const [filterAmountMin, setFilterAmountMin] = useState("");
  const [filterAmountMax, setFilterAmountMax] = useState("");
  const [budgetInput, setBudgetInput] = useState("");
  const [filterDateFrom, setFilterDateFrom] = useState("");
  const [filterDateTo, setFilterDateTo] = useState("");
  const [showFilters, setShowFilters] = useState(false);

  // Режим удаления
  const [deleteMode, setDeleteMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [singleDelete, setSingleDelete] = useState<Client | null>(null);
  const [deleting, setDeleting] = useState(false);
  const dragRef = useRef(false);

  const hasAdvancedFilters = filterName || filterDistrict || filterBroker || filterRooms || filterJk || filterAddress || filterAreaMin || filterAreaMax || filterAmountMin || filterAmountMax || filterDateFrom || filterDateTo;
  const hasActiveFilters = hasAdvancedFilters || filterCompleted;

  const resetAllFilters = () => {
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
    return () => window.removeEventListener("pointerup", up);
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
    toggleSelect(id);
  };

  const handleRowPointerDown = (e: React.PointerEvent, id: number) => {
    if (!deleteMode || e.button !== 0) return;
    e.preventDefault();
    dragRef.current = true;
    toggleSelect(id);
  };

  const handleRowPointerEnter = (id: number) => {
    if (!deleteMode || !dragRef.current) return;
    toggleSelect(id);
  };

  const exitDeleteMode = () => {
    setDeleteMode(false);
    setSelectedIds(new Set());
  };

  // Опции фильтров на всю категорию — с distincts-endpoint (а не из загруженной страницы)
  const [uniqueDistricts, setUniqueDistricts] = useState<string[]>([]);
  const [uniqueJk, setUniqueJk] = useState<string[]>([]);
  const brokerNames = useMemo(() => allProfiles.map(p => profileName(p)).filter(Boolean).sort(), [allProfiles]);

  // Тоталы с counts-endpoint: total — scope типа, totalAll — все фильтры кроме
  // статуса (для «Всего»; null пока RPC старый), byStatusAll — то же по статусам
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
    if (showArchive) p.set("activeOnly", "0");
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
    const cacheKey = category + ":" + typesParam;
    const hadRows = clientsRef.current.length > 0;
    if (reset) {
      const cached = isDefaultView ? clientsCache[cacheKey] : undefined;
      if (cached) {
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
      // Новый сброс перебивает зависшую догрузку: устаревший «Показать ещё» уже
      // прерван AbortController выше, а его finally выходит по неактуальному
      // контроллеру, не сбрасывая флаг — иначе кнопка навсегда бы осталась
      // disabled с «Загрузка…».
      setLoadingMore(false);
    } else {
      setLoadingMore(true);
    }
    try {
      const params = buildListParams(offset);
      const res = await fetch("/api/clients/" + category + "?" + params.toString(), { signal: ctl.signal });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Ошибка загрузки");
      const rows: Client[] = Array.isArray(data) ? data : data.rows || [];
      // Legacy-массив (на случай отката API): режем страницу на клиенте
      const page = Array.isArray(data) ? rows.slice(offset, offset + PAGE_SIZE) : rows;
      const total: number = Array.isArray(data) ? data.length : data.total || 0;
      const counts: StatusCounts = Array.isArray(data)
        ? { byType: {}, byStatus: {}, byStatusAll: null }
        : { byType: data.byType || {}, byStatus: data.byStatus || {}, byStatusAll: data.byStatusAll ?? null };
      if (reset) {
        const fetchedTotalAll: number | null = Array.isArray(data) ? null : (data.totalAll ?? null);
        setClients(page);
        setTotalCount(total);
        setTotalAll(fetchedTotalAll);
        setStatusCounts(counts);
        // Страница короче PAGE_SIZE — конец выборки; не ждать повторного клика
        // «Показать ещё», чтобы поймать пустую вторую страницу.
        setHasMore(page.length >= PAGE_SIZE);
        if (isDefaultView && !Array.isArray(data)) clientsCache[cacheKey] = { rows: page, total, totalAll: fetchedTotalAll, counts };
      } else {
        setClients(prev => [...prev, ...page]);
        if (page.length < PAGE_SIZE) setHasMore(false);
      }
    } catch (err) {
      if (err instanceof Error && err.name === "AbortError") return;
      if (reset && clientsRef.current.length === 0) setError(err instanceof Error ? err.message : "Ошибка загрузки");
    } finally {
      if (listAbort.current !== ctl) return;
      if (reset) setLoading(false);
      else setLoadingMore(false);
    }
  }, [category, typesParam, isDefaultView, buildListParams]);

  const loadDistincts = useCallback(async () => {
    const cached = distinctsCache[category];
    if (cached) {
      setUniqueDistricts(cached.districts);
      setUniqueJk(cached.jk);
      return;
    }
    try {
      const res = await fetch("/api/clients/" + category + "?distincts=1");
      const data = await res.json();
      if (res.ok) {
        const districts = Array.isArray(data.districts) ? data.districts : [];
        const jk = Array.isArray(data.jk) ? data.jk : [];
        setUniqueDistricts(districts);
        setUniqueJk(jk);
        distinctsCache[category] = { districts, jk };
      }
    } catch {
      // опции фильтров не должны ронять список
    }
  }, [category]);

  // Мутации инвалидируют кэш — следующий монт тянет свежие данные с сервера
  const invalidateClientsCache = useCallback(() => {
    Object.keys(clientsCache).forEach(k => {
      if (k.startsWith(category + ":")) delete clientsCache[k];
    });
    delete distinctsCache[category];
  }, [category]);

  useEffect(() => {
    const refresh = () => { invalidateClientsCache(); void loadAll(true, 0); };
    window.addEventListener("crm-task-created", refresh);
    return () => window.removeEventListener("crm-task-created", refresh);
  }, [invalidateClientsCache, loadAll]);

  // Опции фильтров Район/ЖК, пока список грузится (отдельный запрос, кэш на категорию)
  useEffect(() => {
    loadDistincts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadDistincts]);

  // Селекты/пилюли/категория — немедленно (без дебаунса): сервер отвечает ~130мс
  useEffect(() => {
    loadAll(true, 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, typesParam, filterCompleted, filterDistrict, filterBroker, filterRooms, filterJk, dateOrder]);

  // Свободный ввод — с дебаунсом 350мс, чтобы не дёргать сервер на каждую букву
  useEffect(() => {
    const t = setTimeout(() => {
      loadAll(true, 0);
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, filterName, filterAddress, filterAreaMin, filterAreaMax, filterAmountMin, filterAmountMax, filterDateFrom, filterDateTo]);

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

  const selectedStatusCount = filterCompleted ? (statusFacet[filterCompleted === "Без статуса" ? "" : filterCompleted] ?? 0) : (totalAll ?? totalCount);

  const handleAdd = async (data: ClientFormData) => {
    setShowAdd(false);
    setSaveError(null);
    const temp: Client = { ...data, id: -Date.now(), created_at: new Date().toISOString() };
    setClients(prev => [temp, ...prev]);
    try {
      const res = await fetch("/api/clients/" + category, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      if (!res.ok) throw new Error((await res.json()).error || "Ошибка сохранения");
      const newClient = await res.json();
      setClients(prev => prev.map(c => c.id === temp.id ? newClient : c));
      invalidateClientsCache();
      loadAll(true, 0);
    } catch (err) {
      setClients(prev => prev.filter(c => c.id !== temp.id));
      setSaveError(err instanceof Error ? err.message : "Ошибка сохранения");
    }
  };

  const handleEdit = async (data: ClientFormData) => {
    if (!editClient) return;
    const original = editClient;
    const optimistic: Client = { ...original, ...data };
    setEditClient(null);
    setSaveError(null);
    setClients(prev => prev.map(c => c.id === original.id ? optimistic : c));
    try {
      const res = await fetch("/api/clients/" + category + "/" + original.id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      if (!res.ok) throw new Error((await res.json()).error || "Ошибка сохранения");
      const updated = await res.json();
      setClients(prev => prev.map(c => c.id === updated.id ? updated : c));
      invalidateClientsCache();
      loadAll(true, 0);
    } catch (err) {
      setClients(prev => prev.map(c => c.id === original.id ? original : c));
      setSaveError(err instanceof Error ? err.message : "Ошибка сохранения");
    }
  };

  const handleDelete = async (id: number) => {
    // Оптимистично: строка исчезает сразу, сервер догоняет фоном
    setClients(prev => prev.filter(c => c.id !== id));
    invalidateClientsCache();
    try {
      const res = await fetch("/api/clients/" + category + "/" + id, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json()).error || "Ошибка удаления");
    } catch (err) {
      // Откат: перечитываем список с сервера
      loadAll(true, 0);
      setSaveError(err instanceof Error ? err.message : "Ошибка удаления");
      return;
    }
    loadAll(true, 0);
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

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    // Оптимистично: строки исчезают и режим закрывается сразу
    const removed = new Set(selectedIds);
    setClients(prev => prev.filter(c => !removed.has(c.id)));
    invalidateClientsCache();
    exitDeleteMode();
    setDeleting(true);
    try {
      const res = await fetch("/api/clients/" + category, { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [...removed] }) });
      if (!res.ok) throw new Error((await res.json()).error || "Ошибка удаления");
    } catch (err) {
      loadAll(true, 0);
      setSaveError(err instanceof Error ? err.message : "Ошибка удаления");
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
    loadAll(true, 0);
  };

  const categoryLabel = CATEGORY_LABELS[category] || category;

  const isHouses = propertyType === "houses";
  // Комнаты: показываем в разделе «Квартиры» (в остальных убраны по просьбе)
  const showRoomsCol = propertyType === "apartments";

  return (
    <div>
      {saveError && (
        <div className="mb-4 flex items-center justify-between gap-3 bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">
          <span>Не удалось сохранить: {saveError}</span>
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
          <h1 className="text-2xl font-semibold tracking-tight text-gray-900">Клиенты · {categoryLabel}{propertyType ? " · " + getRentCategoryLabel(propertyType, category) : ""}</h1>
        </div>
        <Button variant="blue" className="gap-2" onClick={() => setShowAdd(true)}>
          <UserPlus className="w-4 h-4" />Добавить клиента
        </Button>
      </div>

      {/* Search + Filters bar */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 mb-3">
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
            <span className="max-w-[11rem] truncate">{filterCompleted || "Все статусы"}</span>
            <span className="shrink-0 rounded-md bg-gray-100 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-gray-700">{selectedStatusCount}</span>
            <ChevronDown className="size-3.5 shrink-0 text-gray-500" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-72 max-w-[calc(100vw-1.5rem)] max-h-[min(28rem,70dvh)] overflow-y-auto">
            <DropdownMenuItem onClick={() => setFilterCompleted("")} className={filterCompleted === "" ? "bg-blue-50 text-blue-700 font-medium" : ""}>
              <span className="w-4 shrink-0">{filterCompleted === "" && <Check className="size-4" />}</span>
              <span className="flex-1">Все клиенты</span>
              <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs font-semibold tabular-nums text-gray-700">{totalAll ?? totalCount}</span>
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
          onClick={() => setShowArchive(value => !value)}>{showArchive ? "Включая архив" : "Показать архив"}</Button>
        {isAdmin && !deleteMode ? (
          <Button variant="outline" onClick={() => { setDeleteMode(true); setSelectedIds(new Set()); }} className="gap-1.5 text-gray-600 hover:text-red-700">
            <Trash2 className="w-4 h-4" />Архивировать
          </Button>
        ) : isAdmin && deleteMode ? (
          <>
            <Button variant="destructive" onClick={() => setConfirmDelete(true)} disabled={selectedIds.size === 0 || deleting} className="gap-1">
              {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              В архив ({selectedIds.size})
            </Button>
            <Button variant="ghost" onClick={exitDeleteMode} className="gap-1 text-gray-500">
              <X className="w-4 h-4" />Отмена
            </Button>
          </>
        ) : null}
      </div>

      {deleteMode && (
        <div className="mb-4 flex items-center gap-2 text-xs text-gray-500 bg-blue-50/60 border border-blue-100 rounded-lg px-3 py-2">
          <CheckSquare className="w-4 h-4 text-blue-500 shrink-0" />
          Выберите клиентов флажками в последнем столбце таблицы. Затем нажмите «В архив».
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

          {hasActiveFilters && (
            <div className="pt-2 border-t">
              <button onClick={resetAllFilters} className="text-xs text-red-500 hover:text-red-600 flex items-center gap-1">
                <X className="w-3 h-3" /> Сбросить все фильтры
              </button>
            </div>
          )}
        </div>
      )}

      {/* Loading / Error — скелетон только на холодном монте; при смене
          фильтра старые строки остаются (keepPreviousData), сверху — «Обновление…» */}
      {loading && clients.length === 0 && (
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
      {(clients.length > 0 || (!loading && !error)) && (
        <TableFrame footer={
            <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-card px-4 py-3 text-xs text-gray-600 rounded-b-xl">
            <span>
              Показано: {clients.length} из {totalCount}
              {loading && clients.length > 0 && <span className="ml-2 text-blue-500">Обновление…</span>}
            </span>
            <div className="flex items-center gap-3">
              {hasMore && clients.length < totalCount && (
                <button
                  onClick={loadMore}
                  disabled={loadingMore}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-blue-600 border border-blue-200 bg-blue-50 hover:bg-blue-100 transition-colors disabled:opacity-50"
                >
                  {loadingMore ? "Загрузка…" : `Показать ещё (${totalCount - clients.length})`}
                </button>
              )}
              {hasActiveFilters && (
                <button onClick={resetAllFilters} className="text-blue-500 hover:text-blue-600">Сбросить всё</button>
              )}
            </div>
          </div>
          }>
          <DataTable className="table-fixed min-w-[1040px] text-left [&_thead_th]:normal-case [&_thead_th]:text-xs [&_thead_th]:tracking-normal">
            <colgroup>
              <col className="w-[22%]" />
              <col className="w-[19%]" />
              <col className="w-[11%]" />
              <col className="w-[14%]" />
              <col className="w-[17%]" />
              <col className="w-[13%]" />
              <col className="w-12" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col" className={TH_STICKY_CLIENT}>Клиент</th>
                <th scope="col">Запрос</th>
                <th scope="col">Бюджет, ₸</th>
                <th scope="col">Статус</th>
                <th scope="col">Следующее действие</th>
                <th scope="col" aria-sort={dateOrder === "created" ? "none" : dateOrder === "desc" ? "descending" : "ascending"}><span>Брокер / </span><button type="button" className="inline-flex items-center gap-1 hover:text-blue-600" onClick={() => setDateOrder(previous => previous === "desc" ? "asc" : "desc")}>Дата обращения <span aria-hidden="true">{dateOrder === "asc" ? "↑" : dateOrder === "desc" ? "↓" : "↕"}</span></button></th>
                <th scope="col" aria-label="Действия" className="text-center">
                  {deleteMode && (
                    <button onClick={handleSelectAll} className="text-gray-600 hover:text-blue-600 transition-colors" aria-label={allVisibleSelected ? "Снять выделение" : "Выделить все"} title={allVisibleSelected ? "Снять выделение" : "Выделить все"}>
                      {allVisibleSelected ? <CheckSquare className="w-4 h-4 text-blue-600" /> : <Square className="w-4 h-4" />}
                    </button>
                  )}
                </th>
              </tr>
            </thead>
            <tbody>
              {clients.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-6 py-16 text-center text-gray-400">
                    <p className="text-lg">Нет клиентов</p>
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
                    "cursor-pointer border-b border-gray-100 group " +
                    (selectedIds.has(c.id) ? "bg-red-50 hover:bg-red-100 " : "hover:bg-gray-50 ")
                  }
                >
                  <td className={"md:sticky md:left-0 md:z-[5] md:border-r md:border-gray-100 " + (selectedIds.has(c.id) ? "bg-red-50 group-hover:bg-red-100" : "bg-card group-hover:bg-gray-50")}>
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
                  <td onClick={e => e.stopPropagation()} title={formatBudgetRange(c.amount_min ?? null, c.amount ?? null)}>
                    {budgetCompact(c.amount_min, c.amount) ? (
                      <span className="text-sm leading-snug font-semibold tabular-nums text-gray-900 dark:text-price">{budgetCompact(c.amount_min, c.amount)} <span className="text-xs font-medium text-gray-500 dark:text-price">₸</span></span>
                    ) : EMPTY}
                  </td>
                  <td onClick={e => e.stopPropagation()}>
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
                  <td>
                    <div className="space-y-1">
                      {c.broker ? (
                        <span className="flex items-center gap-1.5 min-w-0" title={c.broker}>
                          <span aria-hidden="true" className="size-6 rounded-full bg-gray-100 text-[9px] font-semibold text-gray-600 shrink-0 grid place-items-center">{getInitials(c.broker)}</span>
                          <span className="min-w-0 break-words text-xs font-medium text-gray-700">{c.broker}</span>
                        </span>
                      ) : EMPTY}
                      <button type="button" className="block text-left text-xs text-gray-500 tabular-nums hover:text-blue-600 hover:underline" title="Сортировать по дате обращения" onClick={event => { event.stopPropagation(); setDateOrder(previous => previous === "desc" ? "asc" : "desc"); }}>{c.date || "—"}</button>
                    </div>
                  </td>
                  <td className="px-1 text-center" onClick={e => e.stopPropagation()}>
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
                        <DropdownMenuContent align="end" className="w-44">
                          <DropdownMenuItem onClick={() => setViewClient(c)}>
                            <Eye className="w-4 h-4 mr-2" />Просмотр
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setAssignClient(c)}>
                            <ListTodo className="w-4 h-4 mr-2" />Назначить задачу
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setEditClient(c)}>
                            <Edit3 className="w-4 h-4 mr-2" />Редактировать
                          </DropdownMenuItem>
                          {isAdmin && (
                            <DropdownMenuItem onClick={() => setSingleDelete(c)} className="text-red-600 focus:text-red-700 focus:bg-red-50">
                              <Trash2 className="w-4 h-4 mr-2" />В архив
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
      {showAdd && <ClientFormModal defaultType={propertyType ? (propertyType === "houses" && category === "arenda" ? "Дом" : RENT_TYPE_SINGULAR[propertyType]) : ""} category={category} onClose={() => setShowAdd(false)} onSave={handleAdd} />}
      {editClient && <ClientFormModal client={editClient} category={category} onClose={() => setEditClient(null)} onSave={handleEdit} />}
      {viewClient && <ViewClientModal client={viewClient} category={category} isAdmin={isAdmin} onClose={closeViewClient} onEdit={() => { setEditClient(viewClient); closeViewClient(); }} onAssign={() => setAssignClient(viewClient)} onComplete={() => setCompleteClient(viewClient)} />}
      {assignClient && <AssignTaskModal clientName={assignClient.name || ""} clientId={assignClient.id} clientTable={"clients_" + category} onClose={() => setAssignClient(null)} />}
      {linkError && <p role="alert" className="text-sm text-red-600">{linkError}</p>}
      {completeClient && <CompleteDealModal client={completeClient} category={category} onClose={() => setCompleteClient(null)} onDone={() => {
        setCompleteClient(null);
        setViewClient(current => current?.id === completeClient.id ? { ...current, completed: DEAL_DONE_STATUS } : current);
        loadAll(true, 0);
      }} />}

      <ConfirmDialog
        open={confirmDelete}
        title="Архивация клиентов"
        message={`В архив ${selectedIds.size} ${selectedIds.size === 1 ? "клиента" : selectedIds.size < 5 ? "клиентов" : "клиентов"}?`}
        hint="Карточка и история сохранятся."
        confirmLabel="В архив"
        cancelLabel="Отмена"
        onConfirm={handleBulkDelete}
        onCancel={() => setConfirmDelete(false)}
      />

      <ConfirmDialog
        open={!!singleDelete}
        title="Архивация клиента"
        message={`В архив «${singleDelete?.name || "без имени"}»?`}
        hint="Карточка и история сохранятся."
        confirmLabel="В архив"
        cancelLabel="Отмена"
        onConfirm={() => { const target = singleDelete; setSingleDelete(null); if (target) handleDelete(target.id); }}
        onCancel={() => setSingleDelete(null)}
      />
    </div>
  );
}
