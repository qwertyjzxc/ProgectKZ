"use client";
import PartnerBadge from "@/components/PartnerBadge";
import { useListState, useListScroll } from "@/lib/list-memory";
import { Select, SelectOption } from "@/components/ui/select";
import { useState, useEffect, useCallback, useMemo, useRef } from "react";
import Image from "next/image";
import dynamic from "next/dynamic";
import { usePathname, useSearchParams } from "next/navigation";
import { useLinkedRecord } from "@/lib/use-linked-record";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Copy, Check, Loader2, Trash2, Plus, X, Filter, Square, CheckSquare, ChevronLeft, ChevronRight, Building2, Search, ArrowUpRight, MoreHorizontal, Eye, Maximize2 } from "lucide-react";
// Форма тяжёлая (загрузчик файлов, справочники) — отдельным чанком, только при открытии
const AddPropertyForm = dynamic(() => import("@/components/AddPropertyForm"), { ssr: false });
const SendToClientModal = dynamic(() => import("@/components/dashboard/SendToClientModal"), { ssr: false });
import { useEscapeKey } from "@/lib/use-escape";
import ConfirmDialog from "@/components/ConfirmDialog";
import { formatMoney } from "@/lib/format";
import ContextTasks from "@/components/ContextTasks";
import MatchPanel from "@/components/MatchPanel";
import OwnerSummary from "@/components/dashboard/OwnerSummary";
import { LinkedRecordLink, useOpenLinkedCard } from "@/components/LinkedCardNavigation";
import { ownerListLink } from "@/lib/notify-links";
import { useProfile } from "@/lib/profile-context";
import { fileViewHref } from "@/lib/file-links";
import { dealListLink } from "@/lib/notify-links";
import { propertyDirectionLabel, propertyPriceFor } from "@/lib/deal-object-catalog";
import { propertyDisplayTitle } from "@/lib/property-title";
import PropertyWhatsAppButton from "@/components/PropertyWhatsAppButton";
import PropertyPhotoViewer from "@/components/PropertyPhotoViewer";
import PropertyPhotoSlides from "@/components/PropertyPhotoSlides";
import { propertyPhotoUrls, propertyPhotoImageProps } from "@/lib/property-photos";
import RoomCountSelect from "@/components/RoomCountSelect";

export interface Property {
  id: string; title: string; price: number; rental_price?: number | null; rooms: number | null;
  address: string; district?: string; city?: string; building_type?: string; complex_name?: string;
  plot_shape?: string | null; relief?: string | null; restrictions?: string | null;
  year_built?: number; area?: number; bathroom?: string; ceiling_height?: number;
  description: string; image_url: string; image_urls?: string[]; status?: string;
  property_type?: string; contract_number?: string; payment_method?: string; contacts?: string; created_at?: string;
  deal_type?: string; video_url?: string; documents?: string;
  area_unit?: string | null;
  crm_owner_table?: string | null; crm_owner_id?: number | null;
  origin_deal_table?: string | null; origin_deal_id?: number | null;
}

function archivable(p: Property) {
  return p.status !== "Неактивно" && p.status !== "Сдано";
}

const statusColors: Record<string, string> = {
  "Активно": "bg-emerald-100 text-emerald-900",
  "Продано": "bg-slate-100 text-slate-800",
  "Сдано": "bg-blue-100 text-blue-900",
  "Неактивно": "bg-slate-100 text-slate-600",
};

// Предпросмотр объекта «как увидит клиент»: все фото целиком, без служебных данных
// (договор, способ оплаты и контакты собственника здесь не показываются).
export function PropertyPreview({ p, onClose, onEdit, onAdd, onRelease, notice, releaseError, releaseBusy, linkedView = false }: {
  p: Property; onClose: () => void; onEdit?: () => void; onAdd?: () => void; onRelease?: () => void; notice: string; releaseError: string; releaseBusy: boolean; linkedView?: boolean;
}) {
  const title = propertyDisplayTitle(p);
  const photos = propertyPhotoUrls(p.image_url, p.image_urls);
  const [idx, setIdx] = useState(0);
  const [expandedPhotos, setExpandedPhotos] = useState(false);
  const cur = photos[Math.min(idx, Math.max(0, photos.length - 1))];
  let documents: Array<{ name: string; url: string }> = [];
  try {
    const value = JSON.parse(p.documents || "[]");
    if (Array.isArray(value)) documents = value.filter(d => typeof d?.name === "string" && typeof d?.url === "string");
  } catch { /* Older records may have empty attachment metadata. */ }
  const saleLand = p.property_type === "Участок" && (p.deal_type === "pokupka" || p.deal_type === "both");
  const specs: Array<[string, string]> = [
    ["Направление", propertyDirectionLabel(p.deal_type)],
    ["Тип", p.property_type || ""],
    ["Форма участка", saleLand && p.plot_shape || ""],
    ["Рельеф", saleLand && p.relief || ""],
    ["Ограничения", saleLand && p.restrictions || ""],
    ["Комнат", p.property_type !== "Помещение" && p.property_type !== "Участок" && p.rooms != null ? String(p.rooms) : ""],
    ["Площадь", p.area != null ? p.area + " " + (p.area_unit || "м²") : ""],
    ["Район", p.district || ""],
    ["Город", p.city || ""],
    ["ЖК", p.complex_name || ""],
    ["Тип дома", p.building_type || ""],
    ["Год постройки", p.year_built ? p.year_built + " г." : ""],
    ["Санузел", p.bathroom || ""],
    ["Потолки", p.ceiling_height ? p.ceiling_height + " м" : ""],
  ].filter(([, v]) => v) as Array<[string, string]>;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/50" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label="Карточка объекта" className={"flex max-h-dvh w-full flex-col border bg-card sm:rounded-2xl shadow-xl " + (cur ? "max-w-5xl " : "max-w-3xl ") + (linkedView ? "sm:max-h-[86dvh]" : "sm:max-h-[92dvh]")} onClick={e => e.stopPropagation()}>
        <header className="relative shrink-0 border-b px-4 py-4 pr-12 sm:px-6 sm:pr-14">
          <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2 className="text-xl font-semibold tracking-tight text-gray-900 break-words">{p.property_type || "Карточка объекта"}</h2>
            <PartnerBadge phone={p.contacts} />
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xl font-semibold tabular-nums text-gray-900 dark:text-price">{formatMoney(p.price)}{p.deal_type === "arenda" && "/мес"}</span>
              {p.status && <span className={`rounded-md px-2 py-1 text-xs font-medium ${statusColors[p.status] || "bg-gray-100 text-gray-600"}`}>{p.status}</span>}
              {!cur && <span className="text-xs text-muted-foreground">Без фото</span>}
            </div>
            {p.deal_type === "both" && <p className="text-sm text-gray-600">Продажа · Аренда {formatMoney(p.rental_price || 0)}/мес</p>}
            {p.deal_type === "both" && p.status === "Сдано" && <p className="text-xs font-medium text-amber-700">Продажа приостановлена до освобождения объекта</p>}
            {p.address && <p className="text-sm text-gray-500">{p.address}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {p.status === "Активно" && <PropertyWhatsAppButton propertyId={p.id} title={title} price={p.price} rentalPrice={p.deal_type === "both" ? p.rental_price : undefined} />}
            {p.status === "Активно" && onAdd && <Button size="sm" variant="blue" onClick={onAdd}>Добавить клиенту</Button>}
            {p.status === "Сдано" && onRelease && <Button variant="outline" size="sm" disabled={releaseBusy} onClick={onRelease}>Объект освободился</Button>}
            {onEdit && <Button variant="outline" size="sm" onClick={onEdit}>Редактировать</Button>}
          </div>
          </div>
          <Button variant="ghost" size="icon" className="absolute right-2 top-2 sm:right-4 sm:top-4" onClick={onClose} aria-label="Закрыть карточку"><X className="size-5" /></Button>
        </header>
        {releaseError && <p role="alert" className="px-5 py-2 text-sm text-red-700 bg-red-50">{releaseError}</p>}
        {notice && <p role="status" className="px-5 py-2 text-sm text-green-800 bg-green-50">{notice}</p>}
        <div className="min-h-0 overflow-y-auto bg-gray-50/50 p-3 sm:p-4">
          <div className={cur ? "grid gap-3 lg:grid-cols-2 lg:items-start" : ""}>
          {cur && <section className="min-w-0 overflow-hidden rounded-xl border bg-card" aria-label="Фотографии объекта">
          <div className="relative aspect-[4/3] bg-gray-900 flex items-center justify-center">
            <PropertyPhotoSlides images={photos} index={Math.min(idx, photos.length - 1)} sizes="(max-width: 768px) 100vw, 768px" alt={title} />
            <button type="button" className="absolute inset-0 cursor-zoom-in focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white" aria-label="Открыть фотографию на весь экран" onClick={() => setExpandedPhotos(true)}>
              <span className="absolute right-3 top-3 rounded-lg bg-black/60 p-2 text-white"><Maximize2 className="size-5" /></span>
            </button>
            {photos.length> 1 && (
              <>
                <button type="button" onClick={() => setIdx(i => (i - 1 + photos.length) % photos.length)} className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/80 hover:bg-white flex items-center justify-center shadow" aria-label="Предыдущее фото"><ChevronLeft className="w-5 h-5" /></button>
                <button type="button" onClick={() => setIdx(i => (i + 1) % photos.length)} className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/80 hover:bg-white flex items-center justify-center shadow" aria-label="Следующее фото"><ChevronRight className="w-5 h-5" /></button>
                <span className="absolute bottom-2 right-3 text-xs text-white bg-black/50 rounded-full px-2 py-0.5">{Math.min(idx, photos.length - 1) + 1} / {photos.length}</span>
              </>
            )}
          </div>
          {photos.length> 1 && (
            <div className="flex gap-2 overflow-x-auto p-3 border-b bg-gray-50">
              {photos.map((u, i) => (
                <button key={u + i} type="button" aria-label={"Фото " + (i + 1)} aria-pressed={i === idx} onClick={() => setIdx(i)} className={"relative w-20 h-14 shrink-0 rounded-md overflow-hidden border-2 bg-gray-200 " + (i === idx ? "border-blue-500" : "border-transparent hover:border-gray-300")}>
                  <Image {...propertyPhotoImageProps(u, "thumb")} alt="" fill sizes="80px" className="object-contain" />
                </button>
              ))}
            </div>
          )}
          </section>}
          <div className="min-w-0 space-y-3">
            {specs.length> 0 && (
              <section className="rounded-xl border bg-card p-4 space-y-3">
                <h3 className="text-base font-semibold">Характеристики</h3>
                <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-x-3 gap-y-2 text-sm">
                  {specs.map(([k, v]) => (<div key={k} className="min-w-0"><dt className="text-xs text-gray-500">{k}</dt><dd className="mt-1 break-words font-medium text-gray-800">{v}</dd></div>))}
                </dl>
              </section>
            )}
            {(p.crm_owner_table === "owners" && p.crm_owner_id || p.origin_deal_table && p.origin_deal_id) && <section className="rounded-xl border bg-card p-4 space-y-2">
              <h3 className="text-base font-semibold">Связанные карточки</h3>
            {p.crm_owner_table === "owners" && p.crm_owner_id && (
              <OwnerSummary id={p.crm_owner_id} />
            )}
            {p.origin_deal_table && p.origin_deal_id && (
              <p><LinkedRecordLink href={dealListLink(p.origin_deal_table.replace(/^deals_/, ""), p.deal_type, p.origin_deal_id)}
                className="text-sm text-blue-700 hover:underline">Исходная сделка №{p.origin_deal_id}</LinkedRecordLink></p>
            )}
            </section>}
            {p.status === "Активно" && <MatchPanel source="ours" id={p.id} />}
            <ContextTasks context={{ table: "properties", id: p.id }} name={title} />
          </div>
          </div>
          <div className="mt-3 space-y-3 empty:hidden">
            {(p.description || p.video_url?.startsWith("https://")) && <section className="rounded-xl border bg-card p-4 space-y-2">
              <h3 className="text-base font-semibold">Описание и видео</h3>
              {p.description && <p className="text-sm text-gray-700 whitespace-pre-line break-words">{p.description}</p>}
              {p.video_url?.startsWith("https://") && <a className="text-sm text-blue-700 hover:underline" href={p.video_url} target="_blank" rel="noreferrer">Открыть видео</a>}
            </section>}
            {documents.length> 0 && <section className="rounded-xl border bg-card p-4 space-y-2">
              <h4 className="text-base font-semibold">Документы объекта</h4>
              {documents.map(doc => <a key={doc.url} className="block text-sm text-blue-700 hover:underline" href={fileViewHref(doc.url)} target="_blank" rel="noreferrer">{doc.name}</a>)}
            </section>}
          </div>
        </div>
        {expandedPhotos && <PropertyPhotoViewer images={photos} initialIndex={idx} onClose={() => setExpandedPhotos(false)} />}
      </div>
    </div>
  );
}

const PAGE_SIZE = 36;

export default function OurObjectsTab() {
  const canArchive = useProfile().currentProfile?.role === "admin";
  const [archiveError, setArchiveError] = useState("");
  const [props, setProps] = useState<Property[]>([]);
  const [total, setTotal] = useState(0);
  const [loadError, setLoadError] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [editProp, setEditProp] = useState<Property | null>(null);
  const openLinkedCard = useOpenLinkedCard();
  const [filterStatus, setFilterStatus] = useListState("ours.filterStatus", "");
  const [query, setQuery] = useListState("ours.query", "");
  const [direction, setDirection] = useListState("ours.direction", "");
  const [filterCity, setFilterCity] = useListState("ours.filterCity", "");
  const [filterBType, setFilterBType] = useListState("ours.filterBType", "");
  const [filterRooms, setFilterRooms] = useListState("ours.filterRooms", "");
  const [filterBath, setFilterBath] = useListState("ours.filterBath", "");
  const [filterPriceMin, setFilterPriceMin] = useListState("ours.filterPriceMin", "");
  const [filterPriceMax, setFilterPriceMax] = useListState("ours.filterPriceMax", "");
  const [filterAreaMin, setFilterAreaMin] = useListState("ours.filterAreaMin", "");
  const [filterAreaMax, setFilterAreaMax] = useListState("ours.filterAreaMax", "");
  const [filterYearMin, setFilterYearMin] = useListState("ours.filterYearMin", "");
  const [filterYearMax, setFilterYearMax] = useListState("ours.filterYearMax", "");
  const [filterType, setFilterType] = useListState("ours.filterType", "all");
  const [days, setDays] = useListState("ours.days", "");
  const [showFilters, setShowFilters] = useListState("ours.showFilters", false);
  const filters = new URLSearchParams({
    catalogue: "1", q: query.trim(), direction, type: filterType, status: filterStatus,
    city: filterCity, building_type: filterBType, rooms: filterRooms, bathroom: filterBath, days,
    priceMin: filterPriceMin, priceMax: filterPriceMax, areaMin: filterAreaMin, areaMax: filterAreaMax,
    year_builtMin: filterYearMin, year_builtMax: filterYearMax,
  }).toString();
  const [position, setPosition] = useListState("ours.page", { filters, page: 0 });
  const page = position.filters === filters ? position.page : 0;
  const pageKey = filters + "&limit=" + PAGE_SIZE + "&offset=" + (page * PAGE_SIZE);
  const [loadedKey, setLoadedKey] = useState("");
  const loading = pageKey !== loadedKey;
  useListScroll("ours.scroll", !loading);
  const listTop = useRef<HTMLDivElement>(null);
  const [revision, setRevision] = useState(0);
  const load = useCallback(() => setRevision(previous => previous + 1), []);
  const [options, setOptions] = useState<{ cities: string[]; buildings: string[] }>({ cities: [], buildings: [] });
  const [optionsError, setOptionsError] = useState(false);

  const [deleteMode, setDeleteMode] = useState(false);
  const [selection, setSelectedIds] = useState<Set<string>>(new Set());
  const visibleRows = loading ? [] : props;
  const selectedIds = useMemo(() => new Set(props.filter(row => !loading && archivable(row) && selection.has(row.id))
    .map(row => row.id)), [props, loading, selection]);
  const [previewProp, setPreviewProp] = useState<Property | null>(null);
  const [releaseTarget, setReleaseTarget] = useState<Property | null>(null);
  const [releaseBusy, setReleaseBusy] = useState(false);
  const [releaseError, setReleaseError] = useState("");
  const [gallery, setGallery] = useState<string[]>();
  const [pickingProperty, setPickingProperty] = useState<Property | null>(null);
  const [addedToClient, setAddedToClient] = useState<{ propertyId: string; name: string } | null>(null);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const archiveTarget = visibleRows.find(row => row.id === deleteId && archivable(row));
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dragRef = useRef(false);

  const pathname = usePathname();
  const searchParams = useSearchParams();

  // Глубокая ссылка из уведомления: ?view=<uuid> открывает карточку объекта
  const viewParam = searchParams.get("view");
  const [lastViewParam, setLastViewParam] = useState<string | null>(null);
  const { record: linkedProperty, error: linkError } = useLinkedRecord<Property>(
    viewParam ? "/api/properties?id=" + encodeURIComponent(viewParam) : null,
    props.find(property => property.id === viewParam),
  );
  if (viewParam && viewParam !== lastViewParam && linkedProperty) {
    setLastViewParam(viewParam);
    setPreviewProp(linkedProperty);
  } else if (!viewParam && lastViewParam) {
    setLastViewParam(null);
    setPreviewProp(null);
    setEditProp(null);
  }

  const closeProperty = () => {
    setEditProp(null);
    setPreviewProp(null);
    const params = new URLSearchParams(searchParams.toString());
    if (params.has("view")) {
      params.delete("view");
      const qs = params.toString();
      window.history.replaceState(null, "", pathname + (qs ? "?" + qs : ""));
    }
  };
  useEscapeKey(closeProperty, previewProp !== null && pickingProperty === null);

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

  if (position.filters !== filters) {
    setPosition({ filters, page: 0 });
    setSelectedIds(new Set());
    setConfirmDelete(false);
    setDeleteId(null);
    if (filterStatus === "Неактивно") setDeleteMode(false);
  }

  const lastFilters = useRef(filters);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const debounce = lastFilters.current !== filters;
    lastFilters.current = filters;
    const timeout = setTimeout(async () => {
      try {
        const response = await fetch("/api/properties?" + pageKey, { signal });
        if (!response.ok) throw new Error();
        const rows: Property[] = await response.json();
        if (signal.aborted) return;
        const count = Number(response.headers.get("X-Total-Count") ?? rows.length);
        const last = Math.max(0, Math.ceil(count / PAGE_SIZE) - 1);
        if (page > last) {
          setPosition({ filters, page: last });
          setSelectedIds(new Set());
          setConfirmDelete(false);
          return;
        }
        setProps(rows);
        setSelectedIds(prev => new Set(rows.filter(row => archivable(row) && prev.has(row.id)).map(row => row.id)));
        setTotal(count);
        setLoadedKey(pageKey);
        setLoadError("");
      } catch {
        if (!signal.aborted) setLoadError("Не удалось загрузить объекты");
      }
    }, debounce ? 180 : 0);
    return () => { clearTimeout(timeout); controller.abort(); };
  }, [pageKey, page, filters, revision, setPosition]);

  useEffect(() => {
    if (!showFilters) return;
    const controller = new AbortController();
    const { signal } = controller;
    fetch("/api/properties?catalogue=options", { signal })
      .then(response => { if (!response.ok) throw new Error(); return response.json(); })
      .then(values => { if (!signal.aborted) { setOptions(values); setOptionsError(false); } })
      .catch(() => { if (!signal.aborted) setOptionsError(true); });
    return () => controller.abort();
  }, [showFilters, revision]);

  useEffect(() => {
    const refresh = () => { if (!document.hidden && !deleteMode && !deleteId) load(); };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [load, deleteMode, deleteId]);

  const doDel = async () => {
    if (!archiveTarget || deleting) return;
    setDeleting(true);
    setArchiveError("");
    try {
      const response = await window.fetch("/api/properties/" + archiveTarget.id, { method: "DELETE" });
      if (!response.ok) throw new Error("Не удалось архивировать объект");
      setLoadedKey("");
      load();
    } catch {
      setArchiveError("Не удалось архивировать объект");
    } finally {
      setDeleting(false);
      setDeleteId(null);
    }
  };
  const copyLink=async(id:string)=>{await navigator.clipboard.writeText(`${location.origin}/p/${id}`);setCopiedId(id);setTimeout(()=>setCopiedId(null),2000);};
  const activeFilters: [string, string, () => void][] = [
    ["Поиск", query.trim(), () => setQuery("")],
    ["Направление", propertyDirectionLabel(direction), () => setDirection("")],
    ["Статус", filterStatus, () => setFilterStatus("")],
    ["Тип", filterType === "all" ? "" : filterType, () => setFilterType("all")],
    ["Добавлены за", days && days + " дней", () => setDays("")],
    ["Город", filterCity, () => setFilterCity("")],
    ["Тип дома", filterBType, () => setFilterBType("")],
    ["Комнат", filterRooms, () => setFilterRooms("")],
    ["Санузел", filterBath, () => setFilterBath("")],
    ["Цена от", filterPriceMin, () => setFilterPriceMin("")],
    ["Цена до", filterPriceMax, () => setFilterPriceMax("")],
    ["Площадь от", filterAreaMin, () => setFilterAreaMin("")],
    ["Площадь до", filterAreaMax, () => setFilterAreaMax("")],
    ["Год от", filterYearMin, () => setFilterYearMin("")],
    ["Год до", filterYearMax, () => setFilterYearMax("")],
  ];
  const chips = activeFilters.filter(([, value]) => value);
  const hasFilters = chips.length > 0;
  const resetFilters = () => chips.forEach(([, , clear]) => clear());

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleCardPointerDown = (e: React.PointerEvent, id: string) => {
    if (!deleteMode || e.pointerType !== "mouse" || e.button !== 0) return;
    e.preventDefault();
    dragRef.current = true;
    toggleSelect(id);
  };

  const handleCardPointerEnter = (id: string) => {
    if (!deleteMode || !dragRef.current) return;
    toggleSelect(id);
  };

  const handleCardContextMenu = (e: React.MouseEvent, id: string) => {
    if (!deleteMode) return;
    e.preventDefault();
    toggleSelect(id);
  };

  const exitDeleteMode = () => {
    setDeleteMode(false);
    setSelectedIds(new Set());
  };

  const changePage = (next: number) => {
    setPosition({ filters, page: next });
    setSelectedIds(new Set());
    setConfirmDelete(false);
    setDeleteId(null);
    listTop.current?.scrollIntoView({ block: "start" });
  };
  const selectableRows = visibleRows.filter(archivable);
  const allVisibleSelected = selectableRows.length > 0 && selectableRows.every(p => selectedIds.has(p.id));
  const handleSelectAll = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allVisibleSelected) selectableRows.forEach(p => next.delete(p.id));
      else selectableRows.forEach(p => next.add(p.id));
      return next;
    });
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0 || deleting) return;
    setDeleting(true);
    setArchiveError("");
    try {
      const res = await window.fetch("/api/properties", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [...selectedIds] }) });
      if (res.ok) {
        setLoadedKey("");
        load();
        exitDeleteMode();
      } else {
        setArchiveError("Не удалось архивировать выбранные объекты");
      }
    } catch {
      setArchiveError("Не удалось архивировать выбранные объекты");
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  return (
    <div ref={listTop} className="scroll-mt-20">
      {archiveError && <p role="alert" className="mb-3 text-sm text-red-700">{archiveError}</p>}
      {linkError && <p role="alert" className="mb-3 text-sm text-red-700">{linkError}</p>}
      {loadError && <p role="alert" className="mb-3 text-sm text-red-700">{loadError}{" "}
        <button type="button" className="underline" onClick={() => { setLoadError(""); void load(); }}>Повторить</button>
      </p>}
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div><h1 className="text-2xl font-semibold tracking-tight text-gray-900">Наши объекты</h1><p className="mt-1 text-sm text-gray-500">Объекты, сохранённые в базу</p></div>
        <Button variant="blue" onClick={() => setShowAdd(true)}><Plus className="size-4" /> Добавить объект</Button>
      </div>
      {deleteMode && (
        <div className="mb-4 flex items-center gap-2 text-xs text-gray-500 bg-red-50/60 border border-red-100 rounded-lg px-3 py-2">
          {selectableRows.length < visibleRows.length && <span className="text-xs">Сданные и архивные объекты недоступны для архивации</span>}
          <button disabled={!selectableRows.length || deleting} onClick={handleSelectAll} className="inline-flex items-center gap-1 text-red-600 hover:text-red-700 font-medium" title={allVisibleSelected ? "Снять выделение" : "Выделить на странице"}>
            {allVisibleSelected ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4" />}
            {allVisibleSelected ? "Снять выделение" : "Выделить на странице"}
          </button>
          <span className="text-gray-400">•</span>
          <span>Выберите объекты для архива</span>
        </div>
      )}

      <div className="crm-toolbar mb-3">
        <div className="flex w-full flex-wrap items-center gap-2">
          <label className="relative min-w-0 basis-full sm:flex-1 sm:basis-56">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input aria-label="Поиск объекта" maxLength={120} value={query} onChange={event => setQuery(event.target.value)}
              placeholder="Адрес, ЖК или тип объекта" className="h-9 bg-white pl-10 text-sm" />
          </label>
          <Select className="w-auto max-w-full shrink-0" aria-label="Направление" value={direction} onChange={setDirection}>
            <SelectOption value="">Все направления</SelectOption>
            <SelectOption value="arenda">Аренда</SelectOption>
            <SelectOption value="pokupka">Продажа</SelectOption><SelectOption value="both">Аренда и продажа</SelectOption>
          </Select>
          <Select className="w-auto max-w-full shrink-0" aria-label="Статус объекта" value={filterStatus} onChange={setFilterStatus}>
            <SelectOption value="">Все рабочие статусы</SelectOption>
            {Object.keys(statusColors).map(status => <SelectOption key={status}>{status}</SelectOption>)}
          </Select>
        </div>
        <div className="flex w-full flex-wrap items-center justify-between gap-2 border-t pt-3">
          <p className="text-xs font-medium text-gray-500">Найдено объектов: {loading ? "…" : total}</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant={hasFilters || showFilters ? "blue" : "outline"} size="sm" className="gap-1" aria-expanded={showFilters} onClick={()=>setShowFilters(!showFilters)}><Filter className="w-4 h-4"/> Фильтры</Button>
          {canArchive && filterStatus !== "Неактивно" && (!deleteMode ? (
            <Button variant="outline" size="sm" onClick={() => { setDeleteMode(true); setSelectedIds(new Set()); }} className="gap-1 text-red-600 hover:text-red-700">
              <Trash2 className="w-4 h-4"/>В архив
            </Button>
          ) : (
            <>
              <Button variant="destructive" size="sm" onClick={() => setConfirmDelete(true)} disabled={selectedIds.size === 0 || deleting} className="gap-1">
                {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                В архив ({selectedIds.size})
              </Button>
              <Button variant="ghost" size="sm" onClick={exitDeleteMode} className="gap-1 text-gray-500">
                <X className="w-4 h-4"/>Отмена
              </Button>
            </>
          ))}
        </div>
        </div>
        <div className="flex flex-wrap gap-2" aria-label="Тип объекта">
          {["all", "Квартира", "Дом", "Помещение", "Участок"].map(type => (
            <Button key={type} size="sm" variant={filterType === type ? "blue" : "outline"} aria-pressed={filterType === type}
              onClick={() => { setFilterType(type); if (type === "Помещение" || type === "Участок") setFilterRooms(""); }}>{type === "all" ? "Все типы" : type}</Button>
          ))}
        </div>
        {hasFilters && (
          <div className="flex flex-wrap items-center gap-1.5" aria-label="Активные фильтры">
            {chips.map(([label, value, clear]) => (
              <button key={label} type="button" onClick={clear} aria-label={`Снять фильтр «${label} ${value}»`}
                className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs hover:text-blue-600">
                <span className="truncate">{label} {value}</span><X className="size-3 shrink-0" />
              </button>
            ))}
            <Button size="sm" variant="ghost" onClick={resetFilters}>Сбросить всё</Button>
          </div>
        )}
      </div>

      {/* Filter chips */}
      {showFilters&&(
        <div className="crm-panel mb-4 space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-500 w-16">Новые:</span>{[["","Все"],["7","7 дней"],["30","30 дней"],["90","90 дней"]].map(([v,label])=>(<button key={v||"all"} onClick={() => setDays(v)} className={`px-3 py-1 rounded-full text-xs border transition-colors ${days === v?"bg-blue-600 text-white border-blue-600":"bg-white text-gray-600 border-gray-200 hover:bg-gray-50"}`}>{label}</button>))}</div>
          {optionsError && <p role="alert" className="text-sm text-red-700">Не удалось загрузить варианты фильтров. <button className="underline" onClick={load}>Повторить</button></p>}
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-500 w-16">Город:</span><Select aria-label="Город" value={filterCity} onChange={next =>setFilterCity(next)} className="h-8 w-auto text-xs"><SelectOption value="">Все</SelectOption>{[...new Set([filterCity, ...options.cities])].filter(Boolean).map(c=><SelectOption key={c}>{c}</SelectOption>)}</Select></div>
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-500 w-16">Тип дома:</span><Select aria-label="Тип дома" value={filterBType} onChange={next =>setFilterBType(next)} className="h-8 w-auto text-xs"><SelectOption value="">Все</SelectOption>{[...new Set([filterBType, ...options.buildings])].filter(Boolean).map(t=><SelectOption key={t}>{t}</SelectOption>)}</Select></div>
          {filterType !== "Помещение" && filterType !== "Участок" && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-muted-foreground">Комнат</span>
              <RoomCountSelect value={filterRooms} onChange={setFilterRooms} />
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-500 w-16">Санузел:</span><Select aria-label="Санузел" value={filterBath} onChange={next =>setFilterBath(next)} className="h-8 w-auto text-xs"><SelectOption value="">Все</SelectOption><SelectOption>Совмещённый</SelectOption><SelectOption>Раздельный</SelectOption></Select></div>
          <div className="flex items-center gap-2"><span className="text-xs text-gray-500 w-16">Цена:</span><input value={filterPriceMin} onChange={e=>setFilterPriceMin(e.target.value)} placeholder="От" type="number" className="h-9 min-w-0 w-28 rounded-lg border bg-card px-2 text-sm"/><span className="text-xs text-gray-400">—</span><input value={filterPriceMax} onChange={e=>setFilterPriceMax(e.target.value)} placeholder="До" type="number" className="h-9 min-w-0 w-28 rounded-lg border bg-card px-2 text-sm"/></div>
          <div className="flex items-center gap-2"><span className="text-xs text-gray-500 w-16">Площадь:</span><input value={filterAreaMin} onChange={e=>setFilterAreaMin(e.target.value)} placeholder="От, м²" type="number" className="h-9 min-w-0 w-28 rounded-lg border bg-card px-2 text-sm"/><span className="text-xs text-gray-400">—</span><input value={filterAreaMax} onChange={e=>setFilterAreaMax(e.target.value)} placeholder="До, м²" type="number" className="h-9 min-w-0 w-28 rounded-lg border bg-card px-2 text-sm"/></div>
          <div className="flex items-center gap-2"><span className="text-xs text-gray-500 w-16">Год:</span><input value={filterYearMin} onChange={e=>setFilterYearMin(e.target.value)} placeholder="От" type="number" className="h-9 min-w-0 w-28 rounded-lg border bg-card px-2 text-sm"/><span className="text-xs text-gray-400">—</span><input value={filterYearMax} onChange={e=>setFilterYearMax(e.target.value)} placeholder="До" type="number" className="h-9 min-w-0 w-28 rounded-lg border bg-card px-2 text-sm"/></div>
        </div>
      )}

      {loading && !loadError && <div role="status" aria-label="Загрузка объектов" className="crm-panel p-12 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-gray-400"/></div>}
      {!loading && !visibleRows.length && <div className="crm-panel p-10 text-center text-sm text-muted-foreground">
        {hasFilters ? "По выбранным фильтрам объектов нет." : "Объектов пока нет."}
        {hasFilters && <Button variant="outline" size="sm" className="ml-2" onClick={resetFilters}>Сбросить фильтры</Button>}
      </div>}
      {visibleRows.length > 0 && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,15.5rem),1fr))] gap-x-5 gap-y-6 rounded-xl bg-card p-3 sm:p-4">
          {visibleRows.map(p=>{
            const isSelected = selectedIds.has(p.id);
            const photos = propertyPhotoUrls(p.image_url, p.image_urls);
            const cover = photos[0];
            const title = propertyDisplayTitle(p);
            const location = (p.complex_name || "").trim();
            const address = (p.address || p.district || p.city || "").trim();
            const directionLabel = propertyDirectionLabel(p.deal_type);
            const displayedPrice = propertyPriceFor(p, direction);
            const rentView = p.deal_type === "arenda" || (p.deal_type === "both" && direction === "arenda");
            const displayedPriceText = displayedPrice ? formatMoney(displayedPrice) + (rentView ? "/мес" : "") : "Цена не указана";
            return (
            <div
              key={p.id}
              onPointerDown={e => archivable(p) && handleCardPointerDown(e, p.id)}
              onPointerEnter={() => archivable(p) && handleCardPointerEnter(p.id)}
              onContextMenu={e => archivable(p) && handleCardContextMenu(e, p.id)}
              className={
                "group relative isolate flex min-w-0 flex-col rounded-xl transition-colors " +
                (isSelected ? "bg-red-50 ring-2 ring-red-400 " : deleteMode ? archivable(p) ? "hover:bg-red-50 hover:ring-1 hover:ring-red-300" : "opacity-60" : "cursor-pointer")
              }
>
              {deleteMode && archivable(p) && (
                <div className="absolute top-2 right-2 z-10">
                  <button
                    onPointerDown={e => e.stopPropagation()}
                    onContextMenu={e => e.stopPropagation()}
                    onClick={e => { e.stopPropagation(); toggleSelect(p.id); }}
                    className="w-6 h-6 rounded bg-white shadow-sm border flex items-center justify-center text-gray-500 hover:text-red-600 transition-colors"
>
                    {isSelected ? <CheckSquare className="w-4 h-4 text-red-500" /> : <Square className="w-4 h-4" />}
                  </button>
                </div>
              )}
              <div className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-xl bg-muted">
                {cover ? <Image {...propertyPhotoImageProps(cover, "card")} alt="" fill sizes="(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw"
                  className="object-cover transition-transform duration-300 group-hover:scale-[1.02]" /> : <Building2 className="size-12 text-slate-300" aria-hidden="true" />}
                {cover && !deleteMode && <button type="button" aria-label="Открыть фотографии" className="absolute inset-0 z-10 cursor-zoom-in rounded-xl focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white"
                  onClick={() => setGallery(photos)} />}
                {cover && !deleteMode && <span className="pointer-events-none absolute bottom-2 right-2 z-[11] rounded-md bg-black/55 px-2 py-0.5 text-xs font-medium text-white"><Maximize2 className="mr-1 inline size-3.5" aria-hidden="true" />{photos.length} фото</span>}
                {p.status && <span className={"pointer-events-none absolute top-2 left-2 z-[2] rounded-md px-2.5 py-1 text-xs font-medium " + (statusColors[p.status] || statusColors["Неактивно"])}>{p.status}</span>}
              </div>
              <div className="flex min-w-0 items-start gap-1.5 pt-2.5">
                <div className="min-w-0 flex-1 wrap-anywhere pt-0.5">
                  {deleteMode ? <p className="text-lg font-semibold leading-tight tabular-nums text-foreground">{displayedPriceText}</p> : (
                    <button type="button" aria-label={"Открыть объект: " + title} onClick={() => setPreviewProp(p)} className="block max-w-full text-left rounded-md text-lg font-semibold leading-tight tabular-nums text-foreground hover:text-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500 after:absolute after:inset-0 after:z-[1] after:rounded-xl">
                      {displayedPriceText}
                    </button>
                  )}
                  <PartnerBadge phone={p.contacts} />
                  {p.deal_type === "both" && <p className="mt-1 text-xs font-medium text-gray-600">{rentView ? "Продажа " + formatMoney(p.price) : "Аренда " + formatMoney(p.rental_price || 0) + "/мес"}{p.status === "Сдано" && " · продажа приостановлена"}</p>}
                  <p className="mt-1 text-sm font-medium leading-snug text-gray-700">{[
                    p.property_type, p.property_type !== "Помещение" && p.property_type !== "Участок" && p.rooms != null ? p.rooms + " комн." : "", p.area != null ? p.area + " " + (p.area_unit || "м²") : "", directionLabel,
                  ].filter(Boolean).join(" · ") || "—"}</p>
                  {(location || address) && <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-gray-500">{[location && "ЖК " + location.replace(/^ЖК\s+/i, ""), address && address !== location ? address : ""].filter(Boolean).join(" · ")}</p>}
                </div>
                {!deleteMode && <div className="relative z-20 flex shrink-0 items-center gap-0.5" onPointerDown={event => event.stopPropagation()}>
                  {p.status === "Активно" && <PropertyWhatsAppButton compact propertyId={p.id} title={title} price={p.price} rentalPrice={p.deal_type === "both" ? p.rental_price : undefined} />}
                  <DropdownMenu>
                    <DropdownMenuTrigger aria-label={copiedId === p.id ? "Ссылка скопирована" : "Действия с объектом"} className="inline-flex size-8 items-center justify-center rounded-lg text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus-visible:ring-2 focus-visible:ring-blue-500">
                      {copiedId === p.id ? <Check className="size-4 text-green-600" /> : <MoreHorizontal className="size-5" />}
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-52">
                      <DropdownMenuItem onClick={() => setPreviewProp(p)}><Eye className="size-4" /> Открыть объект</DropdownMenuItem>
                      {p.crm_owner_table === "owners" && p.crm_owner_id && <DropdownMenuItem onClick={() => openLinkedCard(ownerListLink("owners", p.crm_owner_id!))}><ArrowUpRight className="size-4" /> Собственник</DropdownMenuItem>}
                      {p.status === "Активно" && <DropdownMenuItem onClick={() => copyLink(p.id)}>{copiedId === p.id ? <Check className="size-4 text-green-600" /> : <Copy className="size-4" />} {copiedId === p.id ? "Ссылка скопирована" : "Скопировать ссылку"}</DropdownMenuItem>}
                      {canArchive && archivable(p) && <DropdownMenuItem className="text-red-600" onClick={() => setDeleteId(p.id)}><Trash2 className="size-4" /> В архив</DropdownMenuItem>}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>}
              </div>
            </div>
            );
          })}
        </div>
      )}
      {!loading && total > PAGE_SIZE && (
        <nav aria-label="Страницы объектов" className="flex flex-wrap items-center justify-center gap-3 py-3">
          <Button variant="outline" size="sm" disabled={page === 0 || deleting} onClick={() => changePage(page - 1)}>
            <ChevronLeft className="size-4" /> Назад
          </Button>
          <span className="text-xs text-muted-foreground" aria-live="polite">
            {page * PAGE_SIZE + 1}–{page * PAGE_SIZE + visibleRows.length} из {total}
          </span>
          <Button variant="outline" size="sm" disabled={(page + 1) * PAGE_SIZE >= total || deleting} onClick={() => changePage(page + 1)}>
            Далее <ChevronRight className="size-4" />
          </Button>
        </nav>
      )}
      {showAdd && <AddPropertyForm onClose={() => setShowAdd(false)} onSuccess={() => { load(); setShowAdd(false); }} />}
      {previewProp && (
        <PropertyPreview key={previewProp.id} p={previewProp} onClose={closeProperty}
          onEdit={() => { setEditProp(previewProp); setPreviewProp(null); }}
          onAdd={() => { setAddedToClient(null); setPickingProperty(previewProp); }}
          onRelease={() => { setReleaseError(""); setReleaseTarget(previewProp); }} releaseBusy={releaseBusy} releaseError={releaseError}
          notice={addedToClient?.propertyId === previewProp.id ? "Добавлено в подборку клиента «" + addedToClient.name + "»" : ""} />
      )}
      {gallery && <PropertyPhotoViewer images={gallery} onClose={() => setGallery(undefined)} />}
      {pickingProperty && (
        <SendToClientModal object={{ source: "ours", property_id: pickingProperty.id, title: propertyDisplayTitle(pickingProperty) }}
          onClose={() => setPickingProperty(null)}
          onDone={name => { setAddedToClient({ propertyId: pickingProperty.id, name }); setPickingProperty(null); }} />
      )}
      {editProp && <AddPropertyForm property={editProp} onClose={closeProperty} onSuccess={() => { load(); closeProperty(); }} />}

      <ConfirmDialog open={!!releaseTarget} title="Объект действительно освободился?" message={releaseTarget ? propertyDisplayTitle(releaseTarget) : ""}
        hint="Аренда будет завершена, объект вернётся в доступные предложения." confirmLabel="Освободить"
        onCancel={() => setReleaseTarget(null)} onConfirm={async () => {
          if (!releaseTarget || releaseBusy) return;
          setReleaseBusy(true);
          const id = releaseTarget.id;
          setReleaseTarget(null);
          try {
            const res = await fetch("/api/properties/" + id, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "reopen" }) });
            if (!res.ok) throw new Error((await res.json()).error || "Не удалось освободить объект");
            setPreviewProp(current => current?.id === id ? { ...current, status: "Активно" } : current); load();
          } catch (error) { setReleaseError(error instanceof Error ? error.message : "Не удалось освободить объект"); } finally { setReleaseBusy(false); }
        }} />
      <ConfirmDialog
        open={!!archiveTarget && !deleting}
        title="Архивация объекта"
        message={archiveTarget ? `Перенести в архив «${propertyDisplayTitle(archiveTarget)}»?` : ""}
        hint="Карточка и вложения сохранятся."
        confirmLabel="В архив"
        cancelLabel="Отмена"
        onConfirm={doDel}
        onCancel={() => setDeleteId(null)}
 />
      <ConfirmDialog
        open={confirmDelete && !deleting && selectedIds.size > 0}
        title="Архивация объектов"
        message={`Перенести в архив выбранные объекты (${selectedIds.size})?`}
        hint={visibleRows.filter(row => selectedIds.has(row.id)).slice(0, 3).map(propertyDisplayTitle).join(", ")
          + (selectedIds.size > 3 ? ` и ещё ${selectedIds.size - 3}` : "") + ". Карточки и вложения сохранятся."}
        confirmLabel="В архив"
        cancelLabel="Отмена"
        onConfirm={handleBulkDelete}
        onCancel={() => setConfirmDelete(false)}
 />
    </div>
  );
}
