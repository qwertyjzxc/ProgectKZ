"use client";
import { Select, SelectOption } from "@/components/ui/select";
import { useState, useEffect, useCallback, useRef } from "react";
import Image from "next/image";
import dynamic from "next/dynamic";
import { usePathname, useSearchParams } from "next/navigation";
import { useLinkedRecord } from "@/lib/use-linked-record";
import { Button } from "@/components/ui/button";
import { Copy, Check, Loader2, Trash2, Plus, X, Filter, Square, CheckSquare, ChevronLeft, ChevronRight } from "lucide-react";
// Форма тяжёлая (загрузчик файлов, справочники) — отдельным чанком, только при открытии
const AddPropertyForm = dynamic(() => import("@/components/AddPropertyForm"), { ssr: false });
const SendToClientModal = dynamic(() => import("@/components/dashboard/SendToClientModal"), { ssr: false });
import { useEscapeKey } from "@/lib/use-escape";
import ConfirmDialog from "@/components/ConfirmDialog";
import { formatMoney } from "@/lib/format";
import { formatPhone } from "@/components/PhoneInput";
import ContextTasks from "@/components/ContextTasks";
import { useProfile } from "@/lib/profile-context";
import { fileViewHref } from "@/lib/file-links";

interface Property {
  id: string; title: string; price: number; rooms: number | null;
  address: string; district?: string; city?: string; building_type?: string; complex_name?: string;
  year_built?: number; area?: number; bathroom?: string; ceiling_height?: number;
  description: string; image_url: string; image_urls?: string[]; status?: string;
  property_type?: string; contract_number?: string; payment_method?: string; contacts?: string; created_at?: string;
  deal_type?: string; video_url?: string; documents?: string;
}

const statusColors: Record<string, string> = {
  "Активно": "bg-yellow-100 text-yellow-800",
  "Продано": "bg-green-100 text-green-800",
  "Сдано": "bg-purple-100 text-purple-800",
  "Неактивно": "bg-red-100 text-red-800",
};

// Предпросмотр объекта «как увидит клиент»: все фото целиком, без служебных данных
// (договор, способ оплаты и контакты собственника здесь не показываются).
function PropertyPreview({ p, onClose, onEdit, onAdd, notice }: {
  p: Property; onClose: () => void; onEdit: () => void; onAdd: () => void; notice: string;
}) {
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
    ["Площадь", p.area != null ? p.area + " м²" : ""],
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
          <h2 className="font-bold text-gray-900 truncate">Предпросмотр объекта</h2>
          <div className="flex items-center gap-2 shrink-0">
            {p.status === "Активно" && <Button size="sm" onClick={onAdd}>Добавить клиенту</Button>}
            <Button variant="outline" size="sm" onClick={onEdit}>Редактировать</Button>
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="Закрыть"><X className="w-4 h-4" /></Button>
          </div>
        </div>
        {notice && <p role="status" className="px-5 py-2 text-sm text-green-800 bg-green-50">{notice}</p>}
        <div className="overflow-y-auto">
          <div className="relative h-[46vh] min-h-[220px] bg-gray-900 flex items-center justify-center">
            {cur ? <Image src={cur} alt={p.title} fill sizes="(max-width: 768px) 100vw, 768px" className="object-contain" /> : <span className="text-gray-400 text-sm">Нет фото</span>}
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
                <button key={u + i} type="button" onClick={() => setIdx(i)} className={"relative w-20 h-14 shrink-0 rounded-md overflow-hidden border-2 bg-gray-200 " + (i === idx ? "border-blue-500" : "border-transparent hover:border-gray-300")}>
                  <Image src={u} alt="" fill sizes="80px" className="object-contain" />
                </button>
              ))}
            </div>
          )}
          <div className="p-5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <h3 className="text-lg font-semibold text-gray-900">{p.title}</h3>
              {p.status && <span className={`text-xs px-2 py-0.5 rounded-full shrink-0 ${statusColors[p.status] || "bg-gray-100 text-gray-500"}`}>{p.status}</span>}
            </div>
            <p className="text-2xl font-bold text-blue-600">{formatMoney(p.price)}</p>
            {p.address && <p className="text-sm text-gray-600">{p.address}</p>}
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
            <ContextTasks context={{ table: "properties", id: p.id }} name={p.title} />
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
  const [filterNew, setFilterNew] = useState("");
  const [showFilters, setShowFilters] = useState(false);

  const [deleteMode, setDeleteMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [previewProp, setPreviewProp] = useState<Property | null>(null);
  const [pickingProperty, setPickingProperty] = useState<Property | null>(null);
  const [addedToClient, setAddedToClient] = useState<{ propertyId: string; name: string } | null>(null);
  useEscapeKey(() => setPreviewProp(null), previewProp !== null && pickingProperty === null);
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
    setEditProp(linkedProperty);
  } else if (!viewParam && lastViewParam) {
    setLastViewParam(null);
    setEditProp(null);
  }

  const closeEdit = () => {
    setEditProp(null);
    const params = new URLSearchParams(searchParams.toString());
    if (params.has("view")) {
      params.delete("view");
      const qs = params.toString();
      window.history.replaceState(null, "", pathname + (qs ? "?" + qs : ""));
    }
  };
  useEscapeKey(() => closeEdit(), editProp !== null);

  useEffect(() => {
    const up = () => { dragRef.current = false; };
    window.addEventListener("pointerup", up);
    return () => window.removeEventListener("pointerup", up);
  }, []);

  const load = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await fetch("/api/properties", { signal });
      if (!response.ok) throw new Error("Не удалось загрузить объекты");
      const rows = await response.json();
      if (!signal?.aborted) { setProps(rows); setLoadError(""); }
    } catch {
      if (!signal?.aborted) setLoadError("Не удалось загрузить объекты");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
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
    return false;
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
    if (filterType !== "all") r = r.filter(p => matchType(p, filterType));
    if (filterNew) {
      const cutoff = Date.now() - Number(filterNew) * 86400000;
      r = r.filter(p => p.created_at ? new Date(p.created_at).getTime()>= cutoff : false);
    }
    if (filterStatus) r = r.filter(p => p.status === filterStatus);
    else r = r.filter(p => p.status !== "Неактивно");
    if (deleteMode) r = r.filter(p => p.status !== "Неактивно");
    if (filterCity) r = r.filter(p => p.city === filterCity);
    if (filterBType) r = r.filter(p => p.building_type === filterBType);
    if (filterRooms) r = r.filter(p => String(p.rooms) === filterRooms);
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
      <div className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Button variant={hasFilters?"default":"outline"} size="sm" className="gap-1" onClick={()=>setShowFilters(!showFilters)}><Filter className="w-4 h-4"/> Фильтры</Button>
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
        <Button className="gap-2 bg-blue-600" onClick={()=>setShowAdd(true)}><Plus className="w-4 h-4"/>Добавить</Button>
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

      {/* Тип объекта */}
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {["all","Квартира","Дом","Участок"].map(t=>{
          const count = t==="all" ? props.length : props.filter(p=>matchType(p,t)).length;
          return (
            <button key={t} onClick={()=>setFilterType(t)} className={"px-4 py-1.5 rounded-lg text-sm font-medium border transition-colors " + (filterType===t?"bg-blue-600 text-white border-blue-600 shadow-sm":"bg-white text-gray-600 border-gray-200 hover:bg-gray-50")}>
              {t==="all"?"Все":t}
              <span className={"ml-1.5 text-xs " + (filterType===t?"text-blue-100":"text-gray-400")}>{count}</span>
            </button>
          );
        })}
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mb-4">
        <div className="bg-white rounded-xl border p-3 text-center"><p className="text-xs text-gray-500">Всего</p><p className="text-xl font-bold text-gray-900">{props.length}</p></div>
        <div className="bg-white rounded-xl border p-3 text-center"><p className="text-xs text-gray-500">Активно</p><p className="text-xl font-bold text-yellow-600">{props.filter(p=>p.status==="Активно").length}</p></div>
        <div className="bg-white rounded-xl border p-3 text-center"><p className="text-xs text-gray-500">Продано</p><p className="text-xl font-bold text-green-600">{props.filter(p=>p.status==="Продано").length}</p></div>
        <div className="bg-white rounded-xl border p-3 text-center"><p className="text-xs text-gray-500">Сдано</p><p className="text-xl font-bold text-purple-600">{props.filter(p=>p.status==="Сдано").length}</p></div>
        <div className="bg-white rounded-xl border p-3 text-center"><p className="text-xs text-gray-500">Неактивно</p><p className="text-xl font-bold text-red-500">{props.filter(p=>p.status==="Неактивно").length}</p></div>
      </div>

      {/* Filter chips */}
      {showFilters&&(
        <div className="mb-4 p-4 bg-white rounded-xl border space-y-3">
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-500 w-16">Новые:</span>{[["","Все"],["7","7 дней"],["30","30 дней"],["90","90 дней"]].map(([v,label])=>(<button key={v||"all"} onClick={()=>setFilterNew(v)} className={`px-3 py-1 rounded-full text-xs border transition-colors ${filterNew===v?"bg-blue-600 text-white border-blue-600":"bg-white text-gray-600 border-gray-200 hover:bg-gray-50"}`}>{label}</button>))}</div>
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-500 w-16">Статус:</span>{["","Активно","Продано","Сдано","Неактивно"].map(s=>(<button key={s} onClick={()=>setFilterStatus(s)} className={`px-3 py-1 rounded-full text-xs border transition-colors ${filterStatus===s?"bg-blue-600 text-white border-blue-600":"bg-white text-gray-600 border-gray-200 hover:bg-gray-50"}`}>{s||"Все"}</button>))}</div>
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-500 w-16">Город:</span><Select aria-label="Город" value={filterCity} onChange={next =>setFilterCity(next)} className="h-8 w-auto text-xs"><SelectOption value="">Все</SelectOption>{[...new Set(props.map(p=>p.city).filter(Boolean))].sort().map(c=><SelectOption key={c}>{c}</SelectOption>)}</Select></div>
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-500 w-16">Тип дома:</span><Select aria-label="Тип дома" value={filterBType} onChange={next =>setFilterBType(next)} className="h-8 w-auto text-xs"><SelectOption value="">Все</SelectOption>{[...new Set(props.map(p=>p.building_type).filter(Boolean))].sort().map(t=><SelectOption key={t}>{t}</SelectOption>)}</Select></div>
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-500 w-16">Кол-во комнат:</span>{["1","2","3","4","5+"].map(n=>(<button key={n} onClick={()=>setFilterRooms(filterRooms===n?"":n)} className={`w-8 h-8 rounded-lg text-xs border transition-colors ${filterRooms===n?"bg-blue-600 text-white border-blue-600":"bg-white text-gray-600 border-gray-200 hover:bg-gray-50"}`}>{n}</button>))}</div>
          <div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-500 w-16">Санузел:</span><Select aria-label="Санузел" value={filterBath} onChange={next =>setFilterBath(next)} className="h-8 w-auto text-xs"><SelectOption value="">Все</SelectOption><SelectOption>Совмещённый</SelectOption><SelectOption>Раздельный</SelectOption></Select></div>
          <div className="flex items-center gap-2"><span className="text-xs text-gray-500 w-16">Цена:</span><input value={filterPriceMin} onChange={e=>setFilterPriceMin(e.target.value)} placeholder="От" type="number" className="h-8 w-28 rounded-lg border px-2 text-xs"/><span className="text-xs text-gray-400">—</span><input value={filterPriceMax} onChange={e=>setFilterPriceMax(e.target.value)} placeholder="До" type="number" className="h-8 w-28 rounded-lg border px-2 text-xs"/></div>
          <div className="flex items-center gap-2"><span className="text-xs text-gray-500 w-16">Площадь:</span><input value={filterAreaMin} onChange={e=>setFilterAreaMin(e.target.value)} placeholder="От, м²" type="number" className="h-8 w-28 rounded-lg border px-2 text-xs"/><span className="text-xs text-gray-400">—</span><input value={filterAreaMax} onChange={e=>setFilterAreaMax(e.target.value)} placeholder="До, м²" type="number" className="h-8 w-28 rounded-lg border px-2 text-xs"/></div>
          <div className="flex items-center gap-2"><span className="text-xs text-gray-500 w-16">Год:</span><input value={filterYearMin} onChange={e=>setFilterYearMin(e.target.value)} placeholder="От" type="number" className="h-8 w-28 rounded-lg border px-2 text-xs"/><span className="text-xs text-gray-400">—</span><input value={filterYearMax} onChange={e=>setFilterYearMax(e.target.value)} placeholder="До" type="number" className="h-8 w-28 rounded-lg border px-2 text-xs"/></div>
        </div>
      )}

      {!loading&&(
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map(p=>{
            const isSelected = selectedIds.has(p.id);
            return (
            <div
              key={p.id}
              onPointerDown={e => handleCardPointerDown(e, p.id)}
              onPointerEnter={() => handleCardPointerEnter(p.id)}
              onContextMenu={e => handleCardContextMenu(e, p.id)}
              onClick={() => { if (!deleteMode) setPreviewProp(p); }}
              className={
                "bg-white rounded-xl shadow-sm border overflow-hidden hover:shadow-md cursor-pointer transition-colors relative " +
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
              <div className="h-72 bg-gradient-to-br from-blue-50 to-indigo-100 flex items-center justify-center overflow-hidden relative">{p.image_url?<><Image src={p.image_url} alt="" aria-hidden fill sizes="100px" className="object-cover blur-2xl scale-125 opacity-50"/><Image src={p.image_url} alt={p.title} fill sizes="(max-width: 768px) 100vw, 400px" className="object-contain relative"/></>:<span className="text-gray-400 text-sm">Нет фото</span>}</div>
              <div className="p-4 space-y-1.5">
                <h3 className="font-semibold text-gray-900 line-clamp-1">{p.title}</h3>
                <div className="flex items-center justify-between">
                  <p className="text-xl font-bold text-blue-600">{formatMoney(p.price)}</p>
                  {p.status&&<span className={`text-xs px-2 py-0.5 rounded-full ${statusColors[p.status]||"bg-gray-100 text-gray-500"}`}>{p.status}</span>}
                </div>
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-gray-500">
                  {p.property_type&&<span className="text-blue-600 font-medium">{p.property_type}</span>}
                  {p.rooms!=null&&<span>{p.rooms}-комн.</span>}
                  {p.area!=null&&<span>{p.area} м²</span>}
                  {p.district&&<span>{p.district}</span>}
                  {p.city&&<span>{p.city}</span>}
                  {p.building_type&&<span>{p.building_type}</span>}
                  {p.complex_name&&<span>{p.complex_name}</span>}
                  {p.year_built&&<span>{p.year_built} г.</span>}
                  {p.bathroom&&<span>{p.bathroom}</span>}
                  {p.ceiling_height&&<span>{p.ceiling_height} м</span>}
                  {p.address&&<span className="line-clamp-1 w-full">{p.address}</span>}
                </div>
                {(p.contract_number||p.payment_method||p.contacts)&&(
                  <div className="pt-2 border-t mt-1.5 space-y-0.5 text-xs">
                    {p.contract_number&&<p><span className="text-gray-400">Договор:</span> <span className="text-gray-700 font-medium">{p.contract_number}</span></p>}
                    {p.payment_method&&<p><span className="text-gray-400">Оплата:</span> <span className="text-gray-700">{p.payment_method}</span></p>}
                    {p.contacts&&<p><span className="text-gray-400">Контакты:</span> <span className="text-gray-700">{formatPhone(p.contacts)||p.contacts}</span></p>}
                  </div>
                )}
                {!deleteMode && (
                  <div className="flex gap-1 pt-2">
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
        <PropertyPreview p={previewProp} onClose={() => setPreviewProp(null)}
          onEdit={() => { setEditProp(previewProp); setPreviewProp(null); }}
          onAdd={() => { setAddedToClient(null); setPickingProperty(previewProp); }}
          notice={addedToClient?.propertyId === previewProp.id ? "Добавлено в подборку клиента «" + addedToClient.name + "»" : ""} />
      )}
      {pickingProperty && (
        <SendToClientModal object={{ source: "ours", property_id: pickingProperty.id, title: pickingProperty.title }}
          onClose={() => setPickingProperty(null)}
          onDone={name => { setAddedToClient({ propertyId: pickingProperty.id, name }); setPickingProperty(null); }} />
      )}
      {editProp&&(<div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={closeEdit}><div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto" onClick={e=>e.stopPropagation()}><div className="flex justify-end mb-2"><Button variant="ghost" size="icon" onClick={closeEdit} className="text-white"><X className="w-5 h-5"/></Button></div><AddPropertyForm property={editProp} onSuccess={()=>{load();closeEdit();}}/></div></div>)}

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
