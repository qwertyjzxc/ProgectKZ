"use client";

import { DataTable, TableFrame } from "@/components/ui/data-table";
import { useState, useEffect, useMemo, useCallback, useRef, Suspense } from "react";
import dynamic from "next/dynamic";
import { useSearchParams, usePathname } from "next/navigation";
import { useLinkedRecord } from "@/lib/use-linked-record";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useEscapeKey } from "@/lib/use-escape";
import Combobox from "@/components/Combobox";
import DatePicker from "@/components/DatePicker";
import { SHYMKENT_DISTRICTS, SHYMKENT_JK } from "@/lib/shymkent";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { MoreHorizontal, Trash2, Edit3, Filter, Search, X, Loader2, Banknote, CalendarDays, Square, CheckSquare, ArrowLeft, History, ListTodo, Upload, FileText, CheckCircle2, Home, MapPin, Ruler, Briefcase, Phone, User, Users, Building2, Eye } from "lucide-react";
import ConfirmDialog from "@/components/ConfirmDialog";
import DealCategorySelector from "@/components/DealCategorySelector";
import DealTypeSelector, { DEAL_CATEGORY_LABELS } from "@/components/DealTypeSelector";
// Модалки сделок — отдельными чанками: грузятся только при открытии
const DealFormModal = dynamic(() => import("@/components/DealFormModal"), { ssr: false });
const DealViewModal = dynamic(() => import("@/components/DealViewModal"), { ssr: false });
const AssignTaskModalDyn = dynamic(() => import("@/components/AssignTaskModal"), { ssr: false });
const CompleteDealModalForDealDyn = dynamic(() => import("@/components/CompleteDealModalForDeal"), { ssr: false });
import MoneyInput from "@/components/MoneyInput";
import { TableBroker, TableContact, TableWhatsApp } from "@/components/ui/table-people";
import { formatDateOnly, todayRuAlmaty, toISODate } from "@/lib/format";
import { analyticsDayBound, dealReportingTime } from "@/lib/analytics-date";
import { isRentalEndingSoon, rentalStatus, RENTAL_STATUS_LABELS } from "@/lib/rental-period";
import { type Deal, type DealFormValues, DEAL_TABLE_MAP, normalizeDealCategory, defaultAreaUnit, isClosedDeal } from "@/lib/deal-types";
import { useProfile } from "@/lib/profile-context";
import { getReference } from "@/lib/ref-cache";
import { parseTaskContext } from "@/lib/task-context";

const TYPE_LABELS: Record<string, string> = {
  kvartiry: "Квартиры",
  pomescheniya: "Помещения",
  zemlya: "Земля",
};

const RENTAL_END_WINDOW_DAYS = 7;

function getDealTypeLabel(id: string, category?: string): string {
  return id === "zemlya" && category === "arenda" ? "Дома" : TYPE_LABELS[id] || id;
}

function objectTypeLabel(type?: string): string {
  if (type === "Квартира" || type === "Квартиры") return "Квартира";
  if (type === "Помещение" || type === "Помещения") return "Помещение";
  if (type === "Дома" || type === "Дом") return "Дом";
  if (type === "Земля" || type === "Участок") return "Участок";
  return type || "—";
}

function dealKindLabel(category?: string): string {
  if (!category) return "—";
  if (category === "arenda") return "Аренда";
  if (category === "prodaja" || category === "pokupka") return "Продажа";
  return category;
}

function smartMatch(field: string | undefined | null, query: string): boolean {
  if (!query) return true;
  if (!field) return false;
  const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
  const cleanField = normalize(field);
  const words = normalize(query).split(/\s+/).filter(Boolean);
  return words.every(word => cleanField.includes(word));
}

// ====== FORM MODAL (вынесена в DealFormModal) ======

function DealsContent({ dealType, category, onBack }: { dealType?: string; category?: string; onBack?: () => void }) {
  const [rentalDay, setRentalDay] = useState(() => toISODate(todayRuAlmaty()));
  useEffect(() => {
    const timer = window.setInterval(() => setRentalDay(toISODate(todayRuAlmaty())), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const canManage = useProfile().currentProfile?.role === "admin";
  const isPomescheniya = dealType === "pomescheniya";
  const isZemlya = dealType === "zemlya";
  const [deals, setDeals] = useState<Deal[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editDeal, setEditDeal] = useState<Deal | null>(null);
  const [viewDeal, setViewDeal] = useState<Deal | null>(null);

  const dealsPathname = usePathname();
  const dealsSearchParams = useSearchParams();

  const dealViewParam = dealsSearchParams.get("view");
  const [lastDealViewParam, setLastDealViewParam] = useState<string | null>(null);
  const dealLink = dealViewParam ? "/api/deals?" + new URLSearchParams({
    type: dealType ?? "", category: category ?? "", id: dealViewParam,
  }) : null;
  const { record: linkedDeal, error: linkError } = useLinkedRecord<Deal>(
    dealLink, deals.find(deal => String(deal.id) === dealViewParam),
  );
  if (dealViewParam && dealViewParam !== lastDealViewParam && linkedDeal) {
    setLastDealViewParam(dealViewParam);
    setViewDeal(linkedDeal);
  } else if (!dealViewParam && lastDealViewParam) {
    setLastDealViewParam(null);
    setViewDeal(null);
  }

  const closeViewDeal = useCallback(() => {
    setViewDeal(null);
    const params = new URLSearchParams(dealsSearchParams.toString());
    if (params.has("view")) {
      params.delete("view");
      const qs = params.toString();
      window.history.replaceState(null, "", dealsPathname + (qs ? "?" + qs : ""));
    }
  }, [dealsSearchParams, dealsPathname]);
  useEscapeKey(closeViewDeal, viewDeal !== null);

  const [searchQuery, setSearchQuery] = useState("");
  const [filterClient, setFilterClient] = useState("");
  const [filterDistrict, setFilterDistrict] = useState("");
  const [filterRooms, setFilterRooms] = useState("");
  const [filterAreaMin, setFilterAreaMin] = useState("");
  const [filterAreaMax, setFilterAreaMax] = useState("");
  const [filterAddress, setFilterAddress] = useState("");
  const [filterJk, setFilterJk] = useState("");
  const [filterBroker, setFilterBroker] = useState("");
  const [filterAmountMin, setFilterAmountMin] = useState("");
  const [filterAmountMax, setFilterAmountMax] = useState("");
  const [filterDateFrom, setFilterDateFrom] = useState("");
  const [filterDateTo, setFilterDateTo] = useState("");
  const [filterRentalEndingSoon, setFilterRentalEndingSoon] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [districtOptions, setDistrictOptions] = useState<string[]>(SHYMKENT_DISTRICTS);
  const [jkOptions, setJkOptions] = useState<string[]>(SHYMKENT_JK);

  // Режим удаления
  const [deleteMode, setDeleteMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [singleDelete, setSingleDelete] = useState<Deal | null>(null);
  const [deleting, setDeleting] = useState(false);
  const areaLabel = (d: Deal) => d.area ? d.area + " " + (d.area_unit || defaultAreaUnit(dealType, category)) : "";
  const propertyDetails: Array<{ label: string; render: (d: Deal) => string | undefined }> = [
    ...(!isPomescheniya && (!isZemlya || category === "arenda") ? [{ label: "Комнат", render: (d: Deal) => d.rooms }] : []),
    ...(isZemlya && category !== "arenda" ? [{ label: "Участок под", render: (d: Deal) => d.plot_type || d.purpose }] : []),
    { label: "Площадь", render: areaLabel },
    ...(isPomescheniya ? [
      { label: "Планировка", render: (d: Deal) => d.layout },
      { label: "Меблировка", render: (d: Deal) => d.furniture },
      { label: "Кто арендует", render: (d: Deal) => d.renter_type },
      { label: "Оплата", render: (d: Deal) => d.payment },
    ] : []),
  ];
  const totalCols = 7 + (deleteMode ? 1 : 0);
  const clientSticky = deleteMode ? "md:left-10" : "md:left-0";
  const [saveError, setSaveError] = useState<string | null>(null);
  const [completeDealTarget, setCompleteDealTarget] = useState<Deal | null>(null);
  const [showTask, setShowTask] = useState(false);
  const dragRef = useRef(false);

  useEffect(() => {
    const up = () => { dragRef.current = false; };
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);

  useEffect(() => {
    getReference("districts").then(d => { if (d.length) setDistrictOptions(d); });
    getReference("residential-complexes").then(c => { if (c.length) setJkOptions(c); });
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

  const hasActiveFilters = filterClient || filterDistrict || filterRooms || filterAreaMin || filterAreaMax || filterAddress || filterJk || filterBroker || filterAmountMin || filterAmountMax || filterDateFrom || filterDateTo;

  const resetAllFilters = () => {
    setSearchQuery("");
    setFilterClient("");
    setFilterDistrict("");
    setFilterRooms("");
    setFilterAreaMin("");
    setFilterAreaMax("");
    setFilterAddress("");
    setFilterJk("");
    setFilterBroker("");
    setFilterAmountMin("");
    setFilterAmountMax("");
    setFilterDateFrom("");
    setFilterDateTo("");
    setFilterRentalEndingSoon(false);
  };

  const fetchDeals = useCallback(() => {
    const url = dealType
      ? "/api/deals?type=" + dealType + (category ? "&category=" + category : "")
      : "/api/deals";
    fetch(url)
      .then(res => res.json())
      .then(data => {
        if (Array.isArray(data)) setDeals(data);
        else if (data.error) setError(data.error);
      })
      .catch(err => setError(err instanceof Error ? err.message : "Ошибка загрузки"))
      .finally(() => setLoading(false));
  }, [dealType, category]);

  useEffect(() => { fetchDeals(); }, [fetchDeals]);

  const stageBase = useMemo(() => {
    let result = deals;
    if (searchQuery) {
      result = result.filter(d =>
        smartMatch(d.name, searchQuery) || smartMatch(d.phone, searchQuery) || smartMatch(d.district, searchQuery) || smartMatch(d.broker, searchQuery) || smartMatch(d.address, searchQuery) || smartMatch(d.jk, searchQuery) || smartMatch(d.contract, searchQuery)
      );
    }
    if (filterClient) {
      result = result.filter(d => smartMatch(d.name, filterClient));
    }
    if (filterDistrict) {
      result = result.filter(d => smartMatch(d.district, filterDistrict));
    }
    if (filterRooms) result = result.filter(d => (d.rooms || "").trim().startsWith(filterRooms));
    if (filterAreaMin) result = result.filter(d => Number(d.area) >= Number(filterAreaMin));
    if (filterAreaMax) result = result.filter(d => Number(d.area) <= Number(filterAreaMax));
    if (filterAddress) {
      result = result.filter(d => smartMatch(d.address, filterAddress));
    }
    if (filterJk) {
      result = result.filter(d => smartMatch(d.jk, filterJk));
    }
    if (filterBroker) {
      result = result.filter(d => smartMatch(d.broker, filterBroker));
    }
    if (filterAmountMin) result = result.filter(d => (d.commission || 0) >= Number(filterAmountMin));
    if (filterAmountMax) result = result.filter(d => (d.commission || 0) <= Number(filterAmountMax));
    if (filterDateFrom) {
      const t = analyticsDayBound(toISODate(filterDateFrom) || "");
      if (t !== null) result = result.filter(d => dealReportingTime(d.completion_date, null) >= t);
    }
    if (filterDateTo) {
      const t = analyticsDayBound(toISODate(filterDateTo) || "", true);
      if (t !== null) result = result.filter(d => dealReportingTime(d.completion_date, null) <= t);
    }
    return result.map(deal => ({ deal, timestamp: dealReportingTime(deal.completion_date, null) }))
      .sort((a, b) => (Number.isFinite(b.timestamp) ? b.timestamp : -Infinity) -
        (Number.isFinite(a.timestamp) ? a.timestamp : -Infinity) || b.deal.id - a.deal.id)
      .map(({ deal }) => deal);
  }, [deals, searchQuery, filterClient, filterDistrict, filterRooms, filterAreaMin, filterAreaMax, filterAddress, filterJk, filterBroker, filterAmountMin, filterAmountMax, filterDateFrom, filterDateTo]);

  const filtered = useMemo(() => filterRentalEndingSoon
    ? stageBase.filter(deal => deal.category === "arenda" && isClosedDeal(deal.completed)
      && isRentalEndingSoon(deal, rentalDay, RENTAL_END_WINDOW_DAYS))
      .sort((a, b) => (a.rental_end_date ?? "").localeCompare(b.rental_end_date ?? ""))
    : stageBase, [filterRentalEndingSoon, stageBase, rentalDay]);

  const handleEdit = async (data: DealFormValues) => {
    if (!editDeal) return;
    setSaveError(null);
    // type не подменяем ключом вкладки (это ломало select и портило данные):
    // таблицу API выбирает по data.dealType, а type хранит человеческое значение.
    const res = await fetch("/api/deals/" + editDeal.id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...data, category: category }) });
    if (res.ok) {
      const updated = await res.json();
      setDeals(prev => prev.map(d => d.id === updated.id ? updated : d));
      setEditDeal(null);
    } else {
      const err = await res.json().catch(() => ({}));
      setSaveError(err.error || "Ошибка сохранения");
    }
  };

  const handleDelete = async (id: number) => {
    const res = await fetch("/api/deals/" + id + "?type=" + dealType, { method: "DELETE" });
    if (res.ok) {
      setDeals(prev => prev.filter(d => d.id !== id));
    } else {
      // Раньше неудача удалялась молча — строка оставалась, а пользователь не знал почему
      const err = await res.json().catch(() => ({}));
      setSaveError((err as { error?: string }).error || "Ошибка удаления");
    }
  };

  const deletable = filtered.filter(d => !isClosedDeal(d.completed));
  const allVisibleSelected = deletable.length > 0 && deletable.every(d => selectedIds.has(d.id));
  const handleSelectAll = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allVisibleSelected) deletable.forEach(d => next.delete(d.id));
      else deletable.forEach(d => next.add(d.id));
      return next;
    });
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setDeleting(true);
    try {
      const res = await fetch("/api/deals", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [...selectedIds], type: dealType, category: category }) });
      if (res.ok) {
        fetchDeals();
        exitDeleteMode();
      } else {
        const response = await res.json().catch(() => ({}));
        setSaveError(response.error || "Ошибка удаления");
      }
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  return (
    <div>
      {saveError && (
        <div className="mb-4 flex items-center justify-between gap-3 bg-red-50 border border-red-200 rounded-xl px-4 py-3 text-sm text-red-700">
          <span>Не удалось сохранить: {saveError}</span>
          <button onClick={() => setSaveError(null)} className="text-red-500 hover:text-red-700 shrink-0"><X className="w-4 h-4" /></button>
        </div>
      )}

      <div className="mb-4 flex items-center justify-between">
        <div>
          {onBack && (
            <button onClick={onBack} className="inline-flex items-center gap-1.5 text-sm mb-2 rounded-md text-gray-500 hover:text-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500 transition-colors">
              <ArrowLeft className="w-4 h-4" />Назад
            </button>
          )}
          <h1 className="text-2xl font-semibold tracking-tight text-gray-900">Сделки · {category ? (DEAL_CATEGORY_LABELS[category] || category) : ""}{dealType ? " · " + getDealTypeLabel(dealType, category) : ""}</h1>
        </div>
      </div>

      {/* Search + Filters */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-card p-3 mb-3">
        <div className="relative min-w-0 basis-full sm:basis-0 sm:flex-1">
          <Input aria-label="Поиск сделок" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Поиск по имени, телефону, району, брокеру..." className="pl-10 h-9 text-sm bg-white" />
          <Search aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
        </div>
        {category === "arenda" && (
          <Button type="button" variant={filterRentalEndingSoon ? "blue" : "outline"} size="sm"
            aria-pressed={filterRentalEndingSoon} onClick={() => setFilterRentalEndingSoon(active => !active)}>
            <CalendarDays className="w-4 h-4" /> Аренда заканчивается (7 дней)
          </Button>
        )}
        <Button variant={showFilters || hasActiveFilters ? "blue" : "outline"} aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)} className="gap-1"><Filter className="w-4 h-4" />Фильтры{hasActiveFilters && <span className="ml-1 w-2 h-2 rounded-full bg-blue-500" />}</Button>
        {canManage && (!deleteMode ? (
          <Button variant="outline" size="sm" onClick={() => { setDeleteMode(true); setSelectedIds(new Set()); }} className="gap-1 text-red-600 hover:text-red-700">
            <Trash2 className="w-4 h-4" />Удалить
          </Button>
        ) : (
          <>
            <Button variant="destructive" size="sm" onClick={() => setConfirmDelete(true)} disabled={selectedIds.size === 0 || deleting} className="gap-1">
              {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
              Удалить ({selectedIds.size})
            </Button>
            <Button variant="ghost" size="sm" onClick={exitDeleteMode} className="gap-1 text-gray-500">
              <X className="w-4 h-4" />Отмена
            </Button>
          </>
        ))}
      </div>

      {deleteMode && (
        <div className="mb-4 flex items-center gap-2 text-xs text-gray-500 bg-blue-50/60 border border-blue-100 rounded-lg px-3 py-2">
          <CheckSquare className="w-4 h-4 text-blue-500 shrink-0" />
          Выберите сделки флажками в таблице, затем нажмите «Удалить».
        </div>
      )}

      {/* Filter panel */}
      {showFilters && (
        <div className="mb-4 p-4 bg-white rounded-xl border shadow-sm space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Клиент</label>
              <Input value={filterClient} onChange={e => setFilterClient(e.target.value)} placeholder="Имя" className="h-9 text-sm bg-white" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Район</label>
              <Combobox value={filterDistrict} onChange={setFilterDistrict} options={districtOptions} placeholder="Любой" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Адрес</label>
              <Input value={filterAddress} onChange={e => setFilterAddress(e.target.value)} placeholder="Улица, дом" className="h-9 text-sm bg-white" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Жилой комплекс</label>
              <Combobox value={filterJk} onChange={setFilterJk} options={jkOptions} placeholder="Любой" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Брокер</label>
              <Input value={filterBroker} onChange={e => setFilterBroker(e.target.value)} placeholder="Брокер" className="h-9 text-sm bg-white" />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Комнат</label>
              <Combobox value={filterRooms} onChange={setFilterRooms} options={["1", "2", "3", "4", "5"]} placeholder="Любые" />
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
              <label className="text-xs text-gray-500 mb-1 block">Сумма комиссии, ₸</label>
              <div className="flex items-center gap-2">
                <MoneyInput value={filterAmountMin} onChange={setFilterAmountMin} placeholder="От" className="w-full h-9" />
                <span className="text-xs text-gray-400">—</span>
                <MoneyInput value={filterAmountMax} onChange={setFilterAmountMax} placeholder="До" className="w-full h-9" />
              </div>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">{category === "arenda" ? "Дата оформления" : "Дата завершения"}</label>
              <div className="flex items-center gap-2">
                <DatePicker aria-label="Дата завершения от" value={filterDateFrom} onChange={setFilterDateFrom} placeholder="От" />
                <span className="text-xs text-gray-400">—</span>
                <DatePicker aria-label="Дата завершения до" value={filterDateTo} onChange={setFilterDateTo} placeholder="До" />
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

      <div className="flex flex-wrap items-center gap-1.5 mb-3">
        <span className="flex items-center gap-1.5 rounded-full bg-blue-600 text-white px-3 py-1 text-xs font-medium">
          <span>Всего</span>
          <span className="font-bold">
            {filtered.length}
            {stageBase.length !== filtered.length && (
              <span className="font-normal opacity-70"> из {stageBase.length}</span>
            )}
          </span>
        </span>
      </div>

      {loading && <div className="bg-white rounded-xl shadow-sm border p-12 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-gray-400" /><p className="text-gray-500 mt-2">Загрузка из Supabase...</p></div>}
      {error && <div className="bg-red-50 border border-red-200 rounded-xl p-4 mb-4 text-sm text-red-700">Ошибка: {error}<button onClick={() => { setLoading(true); setError(null); fetchDeals(); }} className="ml-3 underline text-red-600 hover:text-red-800">Повторить</button></div>}

      {linkError && <p role="alert" className="mb-3 text-sm text-red-600">{linkError}</p>}
      {!loading && !error && (
        <TableFrame footer={
            <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-card px-4 py-3 text-xs text-gray-600">
            <span>Показано: {filtered.length} из {deals.length} сделок</span>
            {(hasActiveFilters || filterRentalEndingSoon) && (
              <button onClick={resetAllFilters} className="text-blue-500 hover:text-blue-600">Сбросить всё</button>
            )}
          </div>
          }>
            <DataTable className="table-fixed min-w-[1040px] text-left [&_thead_th]:normal-case [&_thead_th]:text-xs [&_thead_th]:tracking-normal">
              <colgroup>
                {deleteMode && <col className="w-10" />}
                <col className="w-[23%]" />
                <col className="w-[23%]" />
                <col className="w-[12%]" />
                <col className="w-[13%]" />
                <col className="w-[13%]" />
                <col className="w-[12%]" />
                <col className="w-12" />
              </colgroup>
              <thead><tr>
                {deleteMode && <th scope="col" aria-label="Выбрать сделки" className="md:left-0 md:z-20 px-1">
                  <button type="button" onClick={handleSelectAll} className="text-gray-500 hover:text-blue-600" aria-label={allVisibleSelected ? "Снять выделение" : "Выделить все"}>
                    {allVisibleSelected ? <CheckSquare className="size-4 text-blue-600" /> : <Square className="size-4" />}
                  </button>
                </th>}
                <th scope="col" className={clientSticky + " md:z-20"}>Клиент</th>
                <th scope="col">Объект</th>
                <th scope="col">Комиссия, ₸</th>
                <th scope="col">Статус</th>
                <th scope="col">Договор / Даты</th>
                <th scope="col">Брокер</th>
                <th scope="col" aria-label="Действия" />
              </tr></thead>
              <tbody>
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={totalCols} className="px-6 py-16 text-center text-gray-400">
                      <p className="text-lg">{filterRentalEndingSoon ? "Нет аренд с ближайшим окончанием" : "Нет сделок"}</p>
                      <p className="text-sm mt-1">{filterRentalEndingSoon || deals.length > 0 ? "Попробуйте изменить фильтры" : "Завершите сделку в карточке клиента"}</p>
                      {(filterRentalEndingSoon || deals.length > 0) && <button onClick={resetAllFilters} className="mt-2 text-blue-500 hover:text-blue-600 text-sm">Сбросить фильтры</button>}
                    </td>
                  </tr>
                )}
                {filtered.map(d => {
                  const isSelected = selectedIds.has(d.id);
                  const closed = isClosedDeal(d.completed);
                  const rent = d.category === "arenda" && closed ? rentalStatus(d, rentalDay) : null;
                  const statusLabel = rent ? RENTAL_STATUS_LABELS[rent] : closed ? "Завершена" : d.completed;
                  const statusStyle = rent === "active" || rent === "scheduled" ? "bg-blue-50 text-blue-700"
                    : rent === "undated" ? "bg-amber-50 text-amber-700"
                      : closed ? "bg-green-50 text-green-700"
                        : d.completed === "Отказ" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-700";
                  return (
                  <tr
                    key={d.id}
                    onContextMenu={e => { if (!isClosedDeal(d.completed)) handleRowContextMenu(e, d.id); }}
                    onPointerDown={e => { if (!isClosedDeal(d.completed)) handleRowPointerDown(e, d.id); }}
                    onPointerEnter={() => { if (!isClosedDeal(d.completed)) handleRowPointerEnter(d.id); }}
                    onClick={() => { if (!deleteMode) { setViewDeal(d); } }}
                    className={
                      "cursor-pointer " +
                      (isSelected ? "bg-red-50 hover:bg-red-100 " : "hover:bg-gray-50 ") +
                      "group"
                    }
                  >
                    {deleteMode && (
                      <td className={"md:sticky md:left-0 md:z-[5] px-1 group-hover:bg-inherit! " + (isSelected ? "bg-red-50" : "bg-card")}>
                        <button
                          type="button" disabled={isClosedDeal(d.completed)} aria-label="Выделить сделку"
                          onPointerDown={e => e.stopPropagation()}
                          onContextMenu={e => e.stopPropagation()}
                          onClick={e => { e.stopPropagation(); toggleSelect(d.id); }}
                          className="text-gray-400 hover:text-red-600 disabled:opacity-30"
                        >{isSelected ? <CheckSquare className="size-4 text-red-500" /> : <Square className="size-4" />}</button>
                      </td>
                    )}
                    <td className={"md:sticky md:z-[5] md:border-r md:border-gray-100 " + clientSticky + (isSelected ? " bg-red-50 group-hover:bg-red-100" : " bg-card group-hover:bg-gray-50")}>
                      <div className="flex min-w-0 items-center gap-2">
                        <div className="min-w-0 flex-1 [&>div]:justify-start">
                          {deleteMode ? <TableContact name={d.name || d.client} phone={d.phone} /> : (
                            <button type="button" className="block w-full min-w-0 rounded-md text-left focus-visible:ring-2 focus-visible:ring-blue-500 [&>div]:justify-start" onClick={e => { e.stopPropagation(); setViewDeal(d); }} aria-label={"Открыть сделку: " + (d.name || d.client || "Без имени")}>
                              <TableContact name={d.name || d.client} phone={d.phone} />
                            </button>
                          )}
                        </div>
                        <div className="shrink-0" onClick={e => e.stopPropagation()} onPointerDown={e => e.stopPropagation()}><TableWhatsApp phone={d.phone} /></div>
                      </div>
                    </td>
                    <td>
                      <div className="space-y-1">
                        <p className="break-words text-sm leading-snug font-medium text-gray-800">{[d.address || d.district, d.jk].filter(Boolean).join(" · ") || "—"}</p>
                        <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-xs text-gray-500 leading-snug">
                          {propertyDetails.map(detail => {
                            const value = detail.render(d);
                            return value ? <span key={detail.label}>{detail.label}: {value}</span> : null;
                          })}
                        </div>
                      </div>
                    </td>
                    <td className="text-sm font-semibold tabular-nums text-gray-900">
                      {d.commission == null ? "—" : Number(d.commission).toLocaleString("ru-RU")}
                      {d.commission != null && <span className="ml-1 text-xs font-normal text-gray-500">₸</span>}
                    </td>
                    <td>
                      {statusLabel ? <span className={"inline-flex max-w-full items-start gap-1.5 rounded-md px-2 py-1 text-xs leading-snug font-medium " + statusStyle}>
                        <span aria-hidden="true" className="mt-[5px] size-1.5 shrink-0 rounded-full bg-current" /><span>{statusLabel}</span>
                      </span> : <span className="text-gray-400">—</span>}
                      {(rent === "active" || rent === "scheduled") && d.rental_end_date && (
                        <p className="mt-1 text-xs tabular-nums text-gray-500">До {formatDateOnly(d.rental_end_date)}</p>
                      )}
                    </td>
                    <td>
                      <p className="break-words text-sm font-medium text-gray-700" title={d.contract}>{d.contract || "—"}</p>
                      <p className="mt-1 text-xs tabular-nums text-gray-500">Обращение: {d.date ? formatDateOnly(d.date) : "—"}</p>
                      <p className="mt-0.5 text-xs tabular-nums text-gray-500">{category === "arenda" ? "Оформлена" : "Завершена"}: {d.completion_date ? formatDateOnly(d.completion_date) : "—"}</p>
                    </td>
                    <td><TableBroker name={d.broker} /></td>
                    <td className="text-center" onClick={e => e.stopPropagation()}>
                      {!deleteMode && (
                        <DropdownMenu>
                          <DropdownMenuTrigger onPointerDown={e => e.stopPropagation()} className="inline-flex size-8 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus-visible:ring-2 focus-visible:ring-blue-500" aria-label="Действия по сделке">
                            <MoreHorizontal className="w-4 h-4" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-44">
                            <DropdownMenuItem onClick={() => { setViewDeal(d); }}>
                              <Eye className="w-4 h-4 mr-2" />Просмотр
                            </DropdownMenuItem>
                            <DropdownMenuItem onClick={() => { setViewDeal(d); setShowTask(true); }}>
                              <ListTodo className="w-4 h-4 mr-2" />Назначить задачу
                            </DropdownMenuItem>
                            {canManage && <DropdownMenuItem onClick={() => setEditDeal({ ...d })}>
                              <Edit3 className="w-4 h-4 mr-2" />Редактировать
                            </DropdownMenuItem>}
                            {canManage && !isClosedDeal(d.completed) && <DropdownMenuItem onClick={() => setSingleDelete(d)} className="text-red-600 focus:text-red-700 focus:bg-red-50">
                              <Trash2 className="w-4 h-4 mr-2" />Удалить
                            </DropdownMenuItem>}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </DataTable>
        </TableFrame>
      )}

      {editDeal && <DealFormModal deal={editDeal} onClose={() => setEditDeal(null)} onSave={handleEdit} dealType={dealType || "kvartiry"} />}

      {viewDeal && (
        <DealViewModal
          deal={viewDeal}
          dealType={dealType}
          category={category}
          rentalDay={rentalDay}
          onClose={closeViewDeal}
          onEdit={canManage ? d => { closeViewDeal(); setEditDeal({ ...d }); } : undefined}
          onAssign={() => setShowTask(true)}
          onComplete={d => setCompleteDealTarget(d)}
          onRentalSaved={dates => setDeals(rows => rows.map(deal => deal.id === viewDeal.id ? { ...deal, ...dates } : deal))}
        />
      )}
      {/* ====== OLD VIEW BODY REMOVED (see DealViewModal) ====== */}

      <ConfirmDialog
        open={confirmDelete}
        title="Удаление сделок"
        message={`Удалить ${selectedIds.size} ${selectedIds.size === 1 ? "сделку" : "сделок"}?`}
        hint="Действие необратимо."
        confirmLabel="Удалить"
        cancelLabel="Отмена"
        onConfirm={handleBulkDelete}
        onCancel={() => setConfirmDelete(false)}
      />

      <ConfirmDialog
        open={!!singleDelete}
        title="Удаление сделки"
        message={`Удалить «${singleDelete?.name || "без имени"}»?`}
        hint="Действие необратимо."
        confirmLabel="Удалить"
        cancelLabel="Отмена"
        onConfirm={() => { const target = singleDelete; setSingleDelete(null); if (target) handleDelete(target.id); }}
        onCancel={() => setSingleDelete(null)}
      />

      {showTask && viewDeal && (
        <AssignTaskModalDyn clientName={viewDeal.name || ""}
          context={parseTaskContext(DEAL_TABLE_MAP[dealType || "kvartiry"], viewDeal.id) || undefined}
          onClose={() => setShowTask(false)} />
      )}

      {completeDealTarget && (
        <CompleteDealModalForDealDyn
          deal={completeDealTarget}
          dealType={dealType}
          category={category}
          onClose={() => setCompleteDealTarget(null)}
          onDone={() => { setCompleteDealTarget(null); closeViewDeal(); fetchDeals(); }}
        />
      )}
    </div>
  );
}

export default function DealsPage() {
  return (
    <Suspense fallback={<div className="p-6"><Loader2 className="w-6 h-6 animate-spin" /></div>}>
      <DealsPageInner />
    </Suspense>
  );
}

const VALID_CATEGORIES = ["arenda", "pokupka"];
const VALID_TYPES = ["kvartiry", "pomescheniya", "zemlya"];

function DealsPageInner() {
  const searchParams = useSearchParams();
  const categoryParam = searchParams.get("category");
  const typeParam = searchParams.get("type");
  const normalized = categoryParam ? normalizeDealCategory(categoryParam) : null;
  const selectedCategory = normalized && VALID_CATEGORIES.includes(normalized) ? normalized : null;
  const selectedType = typeParam && VALID_TYPES.includes(typeParam) ? typeParam : null;

  if (!selectedCategory) return <DealCategorySelector onSelect={cat => window.history.replaceState(null, "", "/deals?category=" + cat)} />;
  if (!selectedType) return (
      <DealTypeSelector
        category={selectedCategory}
        onSelect={type => window.history.replaceState(null, "", "/deals?category=" + selectedCategory + "&type=" + type)}
      />
  );

  return (
    <DealsContent
      key={selectedCategory + ":" + selectedType}
      dealType={selectedType}
      category={selectedCategory}
      onBack={() => window.history.replaceState(null, "", "/deals?category=" + selectedCategory)}
    />
  );
}
