"use client";
import { Select, SelectOption } from "@/components/ui/select";
import { useState, useEffect, useCallback, useRef } from "react";
import Image from "next/image";
import dynamic from "next/dynamic";
import { usePathname, useSearchParams } from "next/navigation";
import { useLinkedRecord } from "@/lib/use-linked-record";
import { Button } from "@/components/ui/button";
import { Copy, Check, Loader2, Trash2, Plus, X, Filter, Square, CheckSquare, ChevronLeft, ChevronRight, Building2, MapPin, Search, ArrowUpRight } from "lucide-react";
// Форма тяжёлая (загрузчик файлов, справочники) — отдельным чанком, только при открытии
const AddPropertyForm = dynamic(() => import("@/components/AddPropertyForm"), { ssr: false });
const SendToClientModal = dynamic(() => import("@/components/dashboard/SendToClientModal"), { ssr: false });
import { useEscapeKey } from "@/lib/use-escape";
import ConfirmDialog from "@/components/ConfirmDialog";
import { formatMoney } from "@/lib/format";
import ContextTasks from "@/components/ContextTasks";
import { useProfile } from "@/lib/profile-context";
import { fileViewHref } from "@/lib/file-links";
import { dealListLink, ownerListLink } from "@/lib/notify-links";
import { catalogDirection } from "@/lib/deal-object-catalog";
import { propertyDisplayTitle } from "@/lib/property-title";

interface Property {
  id: string; title: string; price: number; rooms: number | null;
  address: string; district?: string; city?: string; building_type?: string; complex_name?: string;
  year_built?: number; area?: number; bathroom?: string; ceiling_height?: number;
  description: string; image_url: string; image_urls?: string[]; status?: string;
  property_type?: string; contract_number?: string; payment_method?: string; contacts?: string; created_at?: string;
  deal_type?: string; video_url?: string; documents?: string;
  area_unit?: string | null;
  crm_owner_table?: string | null; crm_owner_id?: number | null;
  origin_deal_table?: string | null; origin_deal_id?: number | null;
}

const statusColors: Record<string, string> = {
  "Активно": "bg-emerald-100 text-emerald-900",
  "Продано": "bg-slate-100 text-slate-800",
  "Сдано": "bg-blue-100 text-blue-900",
  "Неактивно": "bg-slate-100 text-slate-600",
};

// Предпросмотр объекта «как увидит клиент»: все фото целиком, без служебных данных
// (договор, способ оплаты и контакты собственника здесь не показываются).
function PropertyPreview({ p, onClose, onEdit, onAdd, notice }: {
  p: Property; onClose: () => void; onEdit: () => void; onAdd: () => void; notice: string;
}) {
  const title = propertyDisplayTitle(p);
  const photos = Array.from(new Set([p.image_url, ...(p.image_urls || [])].filter(Boolean)));
  const [idx, setIdx] = useState(0);
  const cur = photos[Math.min(idx, Math.max(0, photos.length - 1))];
  let documents: Array<{ name: string; url: string }> = [];
  try {
    const value = JSON.parse(p.documents || "[]");
    if (Array.isArray(value)) documents = value.filter(d => typeof d?.name === "string" && typeof d?.url === "string");
  } catch { /* Older records may have empty attachment metadata. */ }
  const specs: Array<[string, string]> = [
    ["Направление", p.deal_type === "arenda" ? "Аренда" : p.deal_type === "pokupka" ? "Продажа" : ""],
    ["Тип", p.property_type || ""],
    ["Комнат", p.rooms != null ? String(p.rooms) : ""],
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
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-2xl w-full max-w-3xl max-h-[92vh] flex flex-col border" onClick={e => e.stopPropagation()}>
        <div className="px-5 py-3 border-b flex flex-wrap items-center justify-between gap-3 shrink-0">
          <h2 className="font-bold text-gray-900 truncate">Карточка объекта</h2>
          <div className="flex items-center gap-2 shrink-0">
            {p.status === "Активно" && <Button size="sm" variant="blue" onClick={onAdd}>Добавить клиенту</Button>}
            <Button variant="outline" size="sm" onClick={onEdit}>Редактировать</Button>
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="Закрыть"><X className="w-4 h-4" /></Button>
          </div>
        </div>
        {notice && <p role="status" className="px-5 py-2 text-sm text-green-800 bg-green-50">{notice}</p>}
        <div className="overflow-y-auto">
          {cur && <div className="relative h-[46vh] min-h-[220px] bg-gray-900 flex items-center justify-center">
            {cur ? <Image src={cur} alt={title} fill sizes="(max-width: 768px) 100vw, 768px" className="object-contain" /> : <span className="text-gray-400 text-sm">Нет фото</span>}
            {photos.length> 1 && (
              <>
                <button type="button" onClick={() => setIdx(i => (i - 1 + photos.length) % photos.length)} className="absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/80 hover:bg-white flex items-center justify-center shadow" aria-label="Предыдущее фото"><ChevronLeft className="w-5 h-5" /></button>
                <button type="button" onClick={() => setIdx(i => (i + 1) % photos.length)} className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/80 hover:bg-white flex items-center justify-center shadow" aria-label="Следующее фото"><ChevronRight className="w-5 h-5" /></button>
                <span className="absolute bottom-2 right-3 text-xs text-white bg-black/50 rounded-full px-2 py-0.5">{Math.min(idx, photos.length - 1) + 1} / {photos.length}</span>
              </>
            )}
          </div>}
          {photos.length> 1 && (
            <div className="flex gap-2 overflow-x-auto p-3 border-b bg-gray-50">
              {photos.map((u, i) => (
                <button key={u + i} type="button" onClick={() => setIdx(i)} className={"relative w-20 h-14 shrink-0 rounded-md overflow-hidden border-2 bg-gray-200 " + (i === idx ? "border-blue-500" : "border-transparent hover:border-gray-300")}>
                  <Image src={u} alt="" fill sizes="80px" className="object-contain" />
                </button>
              ))}
            </div>
          )}
          <div className="p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-lg font-semibold text-gray-900">{title}</h3>
              {p.status && <span className={`text-xs px-2 py-0.5 rounded-full shrink-0 ${statusColors[p.status] || "bg-gray-100 text-gray-500"}`}>{p.status}</span>}
            </div>
            <p className="text-2xl font-bold not-dark:text-blue-600 dark:text-price">{formatMoney(p.price)}</p>
            {p.address && <p className="text-sm text-gray-600">{p.address}</p>}
            {p.crm_owner_table === "owners" && p.crm_owner_id && (
              <a href={ownerListLink("owners", p.crm_owner_id)} className="inline-flex items-center gap-1 text-sm font-medium text-blue-700 hover:underline">
                Карточка собственника <ArrowUpRight className="size-3.5" />
              </a>
            )}
            {p.origin_deal_table && p.origin_deal_id && (
              <p><a href={dealListLink(p.origin_deal_table.replace(/^deals_/, ""), p.deal_type, p.origin_deal_id)}
                className="text-sm text-blue-700 hover:underline">Исходная сделка №{p.origin_deal_id}</a></p>
            )}
            {specs.length> 0 && (
              <dl className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 text-sm">
                {specs.map(([k, v]) => (<div key={k}><dt className="text-xs text-gray-400">{k}</dt><dd className="text-gray-800">{v}</dd></div>))}
              </dl>
            )}
            {p.description && <p className="text-sm text-gray-700 whitespace-pre-line">{p.description}</p>}
            {p.video_url?.startsWith("https://") && <a className="text-sm text-blue-700 hover:underline" href={p.video_url} target="_blank" rel="noreferrer">Открыть видео</a>}
            {documents.length> 0 && <div className="space-y-1">
              <h4 className="text-sm font-medium">Документы объекта</h4>
              {documents.map(doc => <a key={doc.url} className="block text-sm text-blue-700 hover:underline" href={fileViewHref(doc.url)} target="_blank" rel="noreferrer">{doc.name}</a>)}
            </div>}
            <ContextTasks context={{ table: "properties", id: p.id }} name={title} />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function OurObjectsTab() {
  const canArchive = useProfile().currentProfile?.role === "admin";
  const [archiveError, setArchiveError] = useState("");
  const [props, setProps] = useState<Property[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [editProp, setEditProp] = useState<Property | null>(null);
  useEscapeKey(() => setShowAdd(false), showAdd);
  const [filterStatus, setFilterStatus] = useState("");
  const [query, setQuery] = useState("");
  const [direction, setDirection] = useState("");
  const [filterCity, setFilterCity] = useState("");
  const [filterBType, setFilterBType] = useState("");
  const [filterRooms, setFilterRooms] = useState("");
  const [filterBath, setFilterBath] = useState("");
  const [filterPriceMin, setFilterPriceMin] = useState("");
  const [filterPriceMax, setFilterPriceMax] = useState("");
  const [filterAreaMin, setFilterAreaMin] = useState("");
  const [filterAreaMax, setFilterAreaMax] = useState("");
  const [filterYearMin, setFilterYearMin] = useState("");
  const [filterYearMax, setFilterYearMax] = useState("");
  const [filterType, setFilterType] = useState("all");
  const [recent, setRecent] = useState<{ days: string; cutoff: number }>();
  const [showFilters, setShowFilters] = useState(false);

  const [deleteMode, setDeleteMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [previewProp, setPreviewProp] = useState<Property | null>(null);
  const [pickingProperty, setPickingProperty] = useState<Property | null>(null);
  const [addedToClient, setAddedToClient] = useState<{ propertyId: string; name: string } | null>(null);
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
  useEscapeKey(closeProperty, (editProp !== null || previewProp !== null) && pickingProperty === null);

  useEffect(() => {
    const up = () => { dragRef.current = false; };
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);

  const load = useCallback((signal?: AbortSignal) => {
    return fetch("/api/properties", { signal })
      .then(async response => {
        if (!response.ok) throw new Error("Не удалось загрузить объекты");
        const rows = await response.json();
        if (!signal?.aborted) { setProps(rows); setLoadError(""); }
      })
      .catch(() => { if (!signal?.aborted) setLoadError("Не удалось загрузить объекты"); })
      .finally(() => { if (!signal?.aborted) setLoading(false); });
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const [deleteId, setDeleteId] = useState<string | null>(null);
  const doDel = async () => {
    if (!deleteId) return;
    setArchiveError("");
    try {
      const response = await window.fetch("/api/properties/" + deleteId, { method: "DELETE" });
      if (!response.ok) throw new Error("Не удалось архивировать объект");
      setProps(rows => rows.map(row => row.id === deleteId ? { ...row, status: "Неактивно" } : row));
    } catch {
      setArchiveError("Не удалось архивировать объект");
    } finally {
      setDeleteId(null);
    }
  };
  const copyLink=async(id:string)=>{await navigator.clipboard.writeText(`${location.origin}/p/${id}`);setCopiedId(id);setTimeout(()=>setCopiedId(null),2000);};
  const hasFilters = filterStatus||filterCity||filterBType||filterRooms||filterBath||filterPriceMin||filterPriceMax||filterAreaMin||filterAreaMax||filterYearMin||filterYearMax;

  const matchType = (p: Property, type: string): boolean => {
    if (type === "all") return true;
    if (type === "Квартира") return p.property_type === "Квартира" || (!p.property_type && p.rooms != null);
    if (type === "Участок") return p.property_type === "Участок";
    if (type === "Дом") return p.property_type === "Дом" || (!p.property_type && p.rooms == null);
    return p.property_type === type;
  };

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleCardPointerDown = (e: React.PointerEvent, id: string) => {
    if (!deleteMode || e.button !== 0) return;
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

  const filtered = (() => {
    let r = props;
    const term = query.trim().toLocaleLowerCase("ru");
    if (term) r = r.filter(p => [propertyDisplayTitle(p), p.title, p.address, p.complex_name, p.city, p.district].some(
      value => value?.toLocaleLowerCase("ru").includes(term)));
    if (direction) r = r.filter(p => catalogDirection(p.deal_type) === direction);
    if (filterType !== "all") r = r.filter(p => matchType(p, filterType));
    if (recent) r = r.filter(p => p.created_at && new Date(p.created_at).getTime() >= recent.cutoff);
    if (filterStatus) r = r.filter(p => p.status === filterStatus);
    else r = r.filter(p => p.status !== "Неактивно");
    if (deleteMode) r = r.filter(p => p.status !== "Неактивно");
    if (filterCity) r = r.filter(p => p.city === filterCity);
    if (filterBType) r = r.filter(p => p.building_type === filterBType);
    if (filterRooms) r = r.filter(p => filterRooms === "5+" ? (p.rooms ?? 0) >= 5 : String(p.rooms) === filterRooms);
    if (filterBath) r = r.filter(p => p.bathroom === filterBath);
    if (filterPriceMin) r = r.filter(p => p.price>= Number(filterPriceMin));
    if (filterPriceMax) r = r.filter(p => p.price <= Number(filterPriceMax));
    if (filterAreaMin) r = r.filter(p => (p.area||0)>= Number(filterAreaMin));
    if (filterAreaMax) r = r.filter(p => (p.area||0) <= Number(filterAreaMax));
    if (filterYearMin) r = r.filter(p => (p.year_built||0)>= Number(filterYearMin));
    if (filterYearMax) r = r.filter(p => (p.year_built||0) <= Number(filterYearMax));
    return r;
  })();

  const allVisibleSelected = filtered.length> 0 && filtered.every(p => selectedIds.has(p.id));
  const handleSelectAll = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allVisibleSelected) filtered.forEach(p => next.delete(p.id));
      else filtered.forEach(p => next.add(p.id));
      return next;
    });
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setDeleting(true);
    setArchiveError("");
    try {
      const res = await window.fetch("/api/properties", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [...selectedIds] }) });
      if (res.ok) {
        setProps(prev => prev.map(p => selectedIds.has(p.id) ? { ...p, status: "Неактивно" } : p));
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
    <div>
      {archiveError && <p role="alert" className="mb-3 text-sm text-red-700">{archiveError}</p>}
      {linkError && <p role="alert" className="mb-3 text-sm text-red-700">{linkError}</p>}
      {loadError && <p role="alert" className="mb-3 text-sm text-red-700">{loadError}{" "}
        <button type="button" className="underline" onClick={() => { setLoading(true); void load(); }}>Повторить</button>
      </p>}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Button variant={hasFilters || showFilters ? "blue" : "outline"} size="sm" className="gap-1" onClick={()=>setShowFilters(!showFilters)}><Filter className="w-4 h-4"/> Фильтры</Button>
          {canArchive && (!deleteMode ? (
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
        <Button variant="blue" onClick={() => setShowAdd(true)}><Plus className="size-4" /> Добавить объект</Button>
      </div>
      {deleteMode && (
        <div className="mb-4 flex items-center gap-2 text-xs text-gray-500 bg-red-50/60 border border-red-100 rounded-lg px-3 py-2">
          <button onClick={handleSelectAll} className="inline-flex items-center gap-1 text-red-600 hover:text-red-700 font-medium" title={allVisibleSelected ? "Снять выделение" : "Выделить все"}>
            {allVisibleSelected ? <CheckSquare className="w-4 h-4" /> : <Square className="w-4 h-4" />}
            {allVisibleSelected ? "Снять выделение" : "Выделить все"}
          </button>
          <span className="text-gray-400">•</span>
          <span>Выберите объекты для архива</span>
        </div>
      )}
      {loading&&<div className="bg-white rounded-xl shadow-sm border p-12 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-gray-400"/></div>}

      <div className="mb-4 space-y-3 rounded-2xl border bg-card p-4">
        <div className="flex flex-wrap gap-2">
          <label className="relative min-w-56 flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <input aria-label="Поиск объекта" value={query} onChange={event => setQuery(event.target.value)}
              placeholder="Название, адрес или ЖК" className="h-9 w-full rounded-lg border bg-background pr-3 pl-9 text-sm" />
          </label>
          <Select aria-label="Направление" value={direction} onChange={setDirection}>
            <SelectOption value="">Аренда и продажа</SelectOption>
            <SelectOption value="arenda">Аренда</SelectOption>
            <SelectOption value="pokupka">Продажа</SelectOption>
          </Select>
          <Select aria-label="Статус объекта" value={filterStatus} onChange={setFilterStatus}>
            <SelectOption value="">Все рабочие статусы</SelectOption>
            {Object.keys(statusColors).map(status => <SelectOption key={status}>{status}</SelectOption>)}
          </Select>
        </div>
        <div className="flex flex-wrap gap-2" aria-label="Тип объекта">
          {["all", "Квартира", "Дом", "Помещение", "Участок"].map(type => (
            <Button key={type} size="sm" variant={filterType === type ? "blue" : "outline"} aria-pressed={filterType === type}
              onClick={() => setFilterType(type)}>{type === "all" ? "Все типы" : type}</Button>
          ))}
        </div>
      </div>

      {/* Filter chips */}
      {showFilters&&(
        <div className="mb-4 p-4 bg-white rounded-xl border space-y-3">
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-500 w-16">Новые:</span>{[["","Все"],["7","7 дней"],["30","30 дней"],["90","90 дней"]].map(([v,label])=>(<button key={v||"all"} onClick={() => setRecent(v ? { days: v, cutoff: Date.now() - Number(v) * 86400000 } : undefined)} className={`px-3 py-1 rounded-full text-xs border transition-colors ${(recent?.days ?? "") === v?"bg-blue-600 text-white border-blue-600":"bg-white text-gray-600 border-gray-200 hover:bg-gray-50"}`}>{label}</button>))}</div>
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-500 w-16">Город:</span><Select aria-label="Город" value={filterCity} onChange={next =>setFilterCity(next)} className="h-8 w-auto text-xs"><SelectOption value="">Все</SelectOption>{[...new Set(props.map(p=>p.city).filter(Boolean))].sort().map(c=><SelectOption key={c}>{c}</SelectOption>)}</Select></div>
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-500 w-16">Тип дома:</span><Select aria-label="Тип дома" value={filterBType} onChange={next =>setFilterBType(next)} className="h-8 w-auto text-xs"><SelectOption value="">Все</SelectOption>{[...new Set(props.map(p=>p.building_type).filter(Boolean))].sort().map(t=><SelectOption key={t}>{t}</SelectOption>)}</Select></div>
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-500 w-16">Кол-во комнат:</span>{["1","2","3","4","5+"].map(n=>(<button key={n} onClick={()=>setFilterRooms(filterRooms===n?"":n)} className={`w-8 h-8 rounded-lg text-xs border transition-colors ${filterRooms===n?"bg-blue-600 text-white border-blue-600":"bg-white text-gray-600 border-gray-200 hover:bg-gray-50"}`}>{n}</button>))}</div>
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-500 w-16">Санузел:</span><Select aria-label="Санузел" value={filterBath} onChange={next =>setFilterBath(next)} className="h-8 w-auto text-xs"><SelectOption value="">Все</SelectOption><SelectOption>Совмещённый</SelectOption><SelectOption>Раздельный</SelectOption></Select></div>
          <div className="flex items-center gap-2"><span className="text-xs text-gray-500 w-16">Цена:</span><input value={filterPriceMin} onChange={e=>setFilterPriceMin(e.target.value)} placeholder="От" type="number" className="h-8 w-28 rounded-lg border px-2 text-xs"/><span className="text-xs text-gray-400">—</span><input value={filterPriceMax} onChange={e=>setFilterPriceMax(e.target.value)} placeholder="До" type="number" className="h-8 w-28 rounded-lg border px-2 text-xs"/></div>
          <div className="flex items-center gap-2"><span className="text-xs text-gray-500 w-16">Площадь:</span><input value={filterAreaMin} onChange={e=>setFilterAreaMin(e.target.value)} placeholder="От, м²" type="number" className="h-8 w-28 rounded-lg border px-2 text-xs"/><span className="text-xs text-gray-400">—</span><input value={filterAreaMax} onChange={e=>setFilterAreaMax(e.target.value)} placeholder="До, м²" type="number" className="h-8 w-28 rounded-lg border px-2 text-xs"/></div>
          <div className="flex items-center gap-2"><span className="text-xs text-gray-500 w-16">Год:</span><input value={filterYearMin} onChange={e=>setFilterYearMin(e.target.value)} placeholder="От" type="number" className="h-8 w-28 rounded-lg border px-2 text-xs"/><span className="text-xs text-gray-400">—</span><input value={filterYearMax} onChange={e=>setFilterYearMax(e.target.value)} placeholder="До" type="number" className="h-8 w-28 rounded-lg border px-2 text-xs"/></div>
        </div>
      )}

      {!loading && !filtered.length && <div className="rounded-2xl border border-dashed p-10 text-center text-sm text-muted-foreground">
        По выбранным фильтрам объектов нет.
      </div>}
      {!loading && filtered.length > 0 && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {filtered.map(p=>{
            const isSelected = selectedIds.has(p.id);
            const cover = p.image_url || p.image_urls?.[0];
            const title = propertyDisplayTitle(p);
            const location = (p.complex_name || p.district || "").trim();
            const directionLabel = catalogDirection(p.deal_type) === "arenda" ? "Аренда" : catalogDirection(p.deal_type) === "pokupka" ? "Продажа" : "";
            return (
            <div
              key={p.id}
              onPointerDown={e => handleCardPointerDown(e, p.id)}
              onPointerEnter={() => handleCardPointerEnter(p.id)}
              onContextMenu={e => handleCardContextMenu(e, p.id)}
              className={
                "group relative flex h-full flex-col overflow-hidden rounded-2xl border bg-card transition-shadow hover:shadow-md " +
                (isSelected ? "bg-red-100 ring-2 ring-red-400 border-red-400 " : deleteMode ? "hover:bg-red-50/50 hover:ring-1 hover:ring-red-300 " : "hover:ring-1 hover:ring-blue-200")
              }
>
              {deleteMode && (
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
              <div className="relative flex aspect-[16/10] items-center justify-center bg-slate-100">
                {cover ? <Image src={cover} alt="" fill sizes="(max-width: 640px) 100vw, (max-width: 1280px) 50vw, 33vw"
                  className="object-cover" /> : <Building2 className="size-12 text-slate-300" aria-hidden="true" />}
                {p.status && <span className={"absolute top-3 left-3 rounded-full px-2.5 py-1 text-xs font-medium " + (statusColors[p.status] || statusColors["Неактивно"])}>{p.status}</span>}
              </div>
              <div className="flex flex-1 flex-col gap-2 p-4">
                <p className="text-xs font-medium text-slate-600 dark:text-muted-foreground">{[directionLabel, p.property_type].filter(Boolean).join(" · ")}</p>
                <h3 className="text-base leading-snug font-semibold text-slate-900 dark:text-foreground">
                  {deleteMode ? title : <button type="button" onClick={() => setPreviewProp(p)}
                    className="text-left after:absolute after:inset-0 hover:text-blue-700 focus-visible:underline">{title}</button>}
                </h3>
                <p className="text-xl font-semibold tracking-tight text-slate-950 dark:text-price">{p.price ? formatMoney(p.price) : "Цена не указана"}</p>
                {p.address && !title.endsWith(" · " + p.address.trim()) && <p className="flex gap-1.5 text-sm text-muted-foreground">
                  <MapPin className="mt-0.5 size-4 shrink-0" aria-hidden="true" /><span className="line-clamp-2">{p.address}</span>
                </p>}
                <p className="text-xs text-muted-foreground">{[
                  p.rooms != null ? p.rooms + " комн." : "", p.area != null ? p.area + " " + (p.area_unit || "м²") : "",
                  location && !title.endsWith(" · " + location) ? location : "",
                ].filter(Boolean).join(" · ")}</p>
                {!deleteMode && (
                  <div className="relative z-[1] mt-auto flex items-center gap-2 border-t pt-2">
                    {p.crm_owner_table === "owners" && p.crm_owner_id && (
                      <a className="mr-auto inline-flex items-center gap-1 text-xs text-blue-700 hover:underline" href={ownerListLink("owners", p.crm_owner_id)}>
                        Собственник <ArrowUpRight className="size-3" />
                      </a>
                    )}
                    {p.status === "Активно" && <Button aria-label="Скопировать публичную ссылку" variant="outline" size="icon-sm" className="h-7 w-7" onClick={(e)=>{e.stopPropagation();copyLink(p.id);}}>{copiedId===p.id?<Check className="w-3 h-3 text-green-500"/>:<Copy className="w-3 h-3"/>}</Button>}
                    {canArchive && p.status !== "Неактивно" && <Button aria-label="В архив" variant="ghost" size="icon-sm" className="h-7 w-7 text-red-500" onClick={(e)=>{e.stopPropagation();setDeleteId(p.id);}}><Trash2 className="w-3 h-3"/></Button>}
                  </div>
                )}
              </div>
            </div>
            );
          })}
        </div>
      )}
      {showAdd&&(<div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={()=>setShowAdd(false)}><div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto" onClick={e=>e.stopPropagation()}><div className="flex justify-end mb-2"><Button variant="ghost" size="icon" onClick={()=>setShowAdd(false)} className="text-white"><X className="w-5 h-5"/></Button></div><AddPropertyForm onSuccess={()=>{load();setShowAdd(false);}}/></div></div>)}
      {previewProp && (
        <PropertyPreview key={previewProp.id} p={previewProp} onClose={closeProperty}
          onEdit={() => { setEditProp(previewProp); setPreviewProp(null); }}
          onAdd={() => { setAddedToClient(null); setPickingProperty(previewProp); }}
          notice={addedToClient?.propertyId === previewProp.id ? "Добавлено в подборку клиента «" + addedToClient.name + "»" : ""} />
      )}
      {pickingProperty && (
        <SendToClientModal object={{ source: "ours", property_id: pickingProperty.id, title: propertyDisplayTitle(pickingProperty) }}
          onClose={() => setPickingProperty(null)}
          onDone={name => { setAddedToClient({ propertyId: pickingProperty.id, name }); setPickingProperty(null); }} />
      )}
      {editProp&&(<div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={closeProperty}><div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto" onClick={e=>e.stopPropagation()}><div className="flex justify-end mb-2"><Button variant="ghost" size="icon" onClick={closeProperty} className="text-white"><X className="w-5 h-5"/></Button></div><AddPropertyForm property={editProp} onSuccess={()=>{load();closeProperty();}}/></div></div>)}

      <ConfirmDialog
        open={deleteId !== null}
        title="Архивация объекта"
        message="Перенести объект в архив?"
        hint="Карточка и вложения сохранятся."
        confirmLabel="В архив"
        cancelLabel="Отмена"
        onConfirm={doDel}
        onCancel={() => setDeleteId(null)}
 />
      <ConfirmDialog
        open={confirmDelete}
        title="Архивация объектов"
        message={`Перенести в архив выбранные объекты (${selectedIds.size})?`}
        hint="Карточки и вложения сохранятся."
        confirmLabel="В архив"
        cancelLabel="Отмена"
        onConfirm={handleBulkDelete}
        onCancel={() => setConfirmDelete(false)}
 />
    </div>
  );
}
