"use client";
import { useCallback, useEffect, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import FilterPanel, { EMPTY_FILTERS, type SearchFilters } from "@/components/dashboard/FilterPanel";
import KrishaObjectModal, { formatRemovedDate, type KrishaObject } from "@/components/dashboard/KrishaObjectModal";
import SendToClientModal from "@/components/dashboard/SendToClientModal";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Loader2, Building2, RefreshCw, CheckCircle2, X } from "lucide-react";
import { OWN_KRISHA_PROFILE_ID } from "@/lib/krisha-filters";

const AssignTaskModal = dynamic(() => import("@/components/AssignTaskModal"), { ssr: false });

interface PageData {
  items: KrishaObject[];
  total: number;
  page: number;
  perPage: number;
  totalPages: number;
}

const PER_PAGE = 30;

const formatPrice = (o: KrishaObject) =>
  o.price ? new Intl.NumberFormat("ru-RU").format(o.price) + " ₸" + (o.deal_type === "Аренда" ? "/мес" : "") : o.price_text;

function getPageNumbers(current: number, total: number): (number | "...")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const set = new Set<number>([1, total, current - 1, current, current + 1]);
  const sorted = [...set].filter((p) => p >= 1 && p <= total).sort((a, b) => a - b);
  const out: (number | "...")[] = [];
  let prev = 0;
  for (const p of sorted) {
    if (prev && p - prev > 1) out.push("...");
    out.push(p);
    prev = p;
  }
  return out;
}

function Pagination({ page, totalPages, pageNumbers, onChange }: {
  page: number; totalPages: number; pageNumbers: (number | "...")[]; onChange: (p: number) => void;
}) {
  return (
    <div className="fixed bottom-4 right-4 z-40 bg-white rounded-xl shadow-lg border p-3 flex flex-col items-end gap-2">
      <p className="text-xs text-gray-500">Страница {page} из {totalPages}</p>
      <div className="flex items-center gap-1">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => onChange(page - 1)}>Назад</Button>
        {pageNumbers.map((n, i) =>
          n === "..." ? (
            <span key={`dots-${i}`} className="px-1.5 text-gray-400 select-none">…</span>
          ) : (
            <Button key={n} size="sm" variant={n === page ? "default" : "outline"} onClick={() => onChange(n)}>{n}</Button>
          )
        )}
        <Button variant="outline" size="sm" disabled={page >= totalPages} onClick={() => onChange(page + 1)}>Вперёд</Button>
      </div>
    </div>
  );
}

// Карточка в каталоге: основные данные видны без открытия (ТЗ п.15.9) —
// цена, комнаты, площадь, этаж, район, ЖК, адрес, дата обновления.
function ObjectCard({ o, removed, onOpen }: { o: KrishaObject; removed?: boolean; onOpen: () => void }) {
  const removedDate = removed ? formatRemovedDate(o.removed_at || o.last_seen_at) : "";
  const place = [o.district, o.complex_name && "ЖК " + o.complex_name.replace(/^ЖК\s*/i, "")].filter(Boolean).join(" · ");
  return (
    <button
      type="button"
      onClick={onOpen}
      className={"text-left bg-white rounded-xl border shadow-sm overflow-hidden hover:shadow-md transition-shadow group flex flex-col " + (removed ? "opacity-60 saturate-50" : "")}
    >
      <div className="aspect-[4/3] bg-gray-100 relative overflow-hidden w-full">
        {o.image_url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={o.image_url} alt={o.title} loading="lazy" className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300" />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-gray-300"><Building2 className="w-10 h-10" /></div>
        )}
        <Badge className="absolute top-2 left-2 bg-blue-600 text-white">{o.prop_type}</Badge>
        {o.deal_type && <Badge variant="secondary" className="absolute top-2 right-2 bg-white/90">{o.deal_type}</Badge>}
        {removed && (
          <Badge className="absolute bottom-2 left-2 bg-red-600 text-white">
            {removedDate ? "Снято " + removedDate : "Снято с публикации"}
          </Badge>
        )}
      </div>
      <div className="p-4 flex flex-col gap-1.5 flex-1 w-full">
        <p className="text-lg font-bold text-blue-600">{formatPrice(o) || "Цена не указана"}</p>
        <p className="text-sm font-semibold text-gray-900 line-clamp-1">{o.title || "Объект"}</p>
        <div className="flex flex-wrap gap-1.5">
          {o.rooms && <Badge variant="secondary">{o.rooms}</Badge>}
          {o.area && <Badge variant="secondary">{o.area}</Badge>}
          {o.floor && <Badge variant="secondary">{o.floor} эт.</Badge>}
        </div>
        {place && <p className="text-xs text-gray-600 line-clamp-1">{place}</p>}
        <p className="text-xs text-gray-500 line-clamp-1">{o.address || "Адрес не указан"}</p>
        {o.listing_updated && <p className="text-xs text-gray-400 mt-auto pt-1">Обновлено: {o.listing_updated}</p>}
      </div>
    </button>
  );
}

export default function KrishaObjectsTab() {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const objectParam = searchParams.get("object");

  const [mode, setMode] = useState<"live" | "inactive">("live");
  // Все объявления — общая база рынка Krisha; Наши — личный кабинет агентства (ТЗ п.15.6)
  const [scope, setScope] = useState<"all" | "own">("all");

  const [filters, setFilters] = useState<SearchFilters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [items, setItems] = useState<KrishaObject[]>([]);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  // Krisha.kz не ответил — список взят из базы: пометка с датой последней синхронизации
  const [dbNote, setDbNote] = useState("");

  const [inactivePage, setInactivePage] = useState(1);
  const [inactiveData, setInactiveData] = useState<PageData | null>(null);
  const [inactiveLoading, setInactiveLoading] = useState(false);
  const [inactiveRefresh, setInactiveRefresh] = useState(0);

  const [selected, setSelected] = useState<KrishaObject | null>(null);
  const [lastObjectParam, setLastObjectParam] = useState(objectParam);
  if (objectParam !== lastObjectParam) {
    setLastObjectParam(objectParam);
    if (lastObjectParam && String(selected?.krisha_id) === lastObjectParam) setSelected(null);
  }
  const [objectError, setObjectError] = useState<{ id: string; message: string }>();
  const [picking, setPicking] = useState<KrishaObject | null>(null);
  const [taskFor, setTaskFor] = useState<KrishaObject | null>(null);
  const [notice, setNotice] = useState("");

  const loadPage = useCallback((f: SearchFilters, p: number, own: boolean, signal: AbortSignal) => {
    const params: Record<string, string> = {
      dealType: f.dealType, propType: f.propType, district: f.district, jc: f.jc,
      rooms: f.rooms ?? "", budgetFrom: f.budgetFrom, budgetTo: f.budgetTo,
      areaFrom: f.areaFrom, areaTo: f.areaTo, floorFrom: f.floorFrom, floorTo: f.floorTo,
      yearFrom: f.yearFrom, yearTo: f.yearTo, condition: f.condition,
      buildingType: f.buildingType, seller: f.seller,
      page: String(p),
    };
    if (own) params.owner = String(OWN_KRISHA_PROFILE_ID);
    fetch(`/api/krisha?${new URLSearchParams(params).toString()}`, { signal })
      .then((res) => res.json())
      .then((d) => {
        if (signal.aborted) return;
        if (d.items) {
          setItems(d.items);
          setTotalPages(d.totalPages || 1);
          setError("");
          if (d.source === "db") {
            const when = d.syncedAt ? new Date(d.syncedAt).toLocaleDateString("ru-RU") : "дата неизвестна";
            setDbNote(`Krisha.kz сейчас не отвечает (${d.reason || "ошибка"}). Показаны объявления из базы, последнее обновление: ${when}. Фильтры применены не полностью: учитываются сделка, тип, район, бюджет и «Наши».`);
          } else {
            setDbNote("");
          }
        } else {
          setError(d.error || "Не удалось загрузить объявления");
        }
      })
      .catch((err) => { if (!signal.aborted) setError(err instanceof Error ? err.message : "Ошибка загрузки с Krisha.kz"); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
  }, []);

  useEffect(() => {
    if (mode !== "live") return;
    const controller = new AbortController();
    loadPage(filters, page, scope === "own", controller.signal);
    return () => controller.abort();
  }, [loadPage, mode, page, scope, filters]);

  const loadInactive = useCallback((p: number, own: boolean, signal: AbortSignal) => {
    fetch(`/api/objects?status=inactive&page=${p}&perPage=${PER_PAGE}${own ? "&own=1" : ""}`, { signal })
      .then((res) => res.json())
      .then((d) => {
        if (signal.aborted) return;
        if (d.items) { setInactiveData(d); setError(""); }
        else setError(d.error || "Не удалось загрузить снятые объявления");
      })
      .catch((err) => { if (!signal.aborted) setError(err instanceof Error ? err.message : "Ошибка загрузки снятых"); })
      .finally(() => { if (!signal.aborted) setInactiveLoading(false); });
  }, []);

  useEffect(() => {
    if (mode !== "inactive") return;
    const controller = new AbortController();
    loadInactive(inactivePage, scope === "own", controller.signal);
    return () => controller.abort();
  }, [mode, inactivePage, scope, loadInactive, inactiveRefresh]);

  // Ссылка из глобального поиска: /dashboard/krisha?object=<ID> открывает карточку объекта
  const listedObject = objectParam
    ? inactiveData?.items.find(item => String(item.krisha_id) === objectParam)
      ?? items.find(item => String(item.krisha_id) === objectParam)
    : undefined;
  useEffect(() => {
    if (!objectParam) return;
    if (listedObject) {
      setSelected(listedObject);
      return;
    }
    const controller = new AbortController();
    fetch("/api/objects?krisha_id=" + encodeURIComponent(objectParam), { signal: controller.signal })
      .then(async r => {
        const d = await r.json();
        if (controller.signal.aborted) return;
        if (!r.ok || !d.item) throw new Error("Объявление недоступно");
        setObjectError(undefined);
        setSelected(d.item);
      })
      .catch(() => {
        if (!controller.signal.aborted) setObjectError({ id: objectParam, message: "Не удалось открыть объявление" });
      });
    return () => controller.abort();
  }, [objectParam, listedObject]);

  const closeSelected = () => {
    setSelected(null);
    if (objectParam) {
      const sp = new URLSearchParams(searchParams.toString());
      sp.delete("object");
      window.history.replaceState(null, "", pathname + (sp.toString() ? "?" + sp.toString() : ""));
    }
  };

  const handleFiltersChange = useCallback((f: SearchFilters) => {
    if (f === filters && page === 1) return;
    setFilters(f);
    setPage(1);
    setLoading(true);
  }, [filters, page]);

  const switchMode = (m: "live" | "inactive") => {
    if (m === mode) return;
    setMode(m);
    setError("");
    if (m === "inactive") {
      setInactiveLoading(true);
      setInactivePage(1);
    }
  };

  const switchScope = (s: "all" | "own") => {
    if (s === scope) return;
    setScope(s);
    setPage(1);
    setInactivePage(1);
    setLoading(true);
    setInactiveLoading(true);
  };

  const done = (clientName: string) => {
    setNotice("Объект добавлен в подборку клиента «" + clientName + "»");
    setPicking(null);
    setTimeout(() => setNotice(""), 6000);
  };

  const pageNumbers = getPageNumbers(page, totalPages);
  const inactiveTotalPages = inactiveData?.totalPages ?? 1;
  const inactivePageNumbers = getPageNumbers(inactivePage, inactiveTotalPages);

  const tab = (active: boolean) =>
    "px-3 py-1.5 rounded-md text-sm font-medium transition-colors " + (active ? "bg-blue-600 text-white" : "text-gray-600 hover:bg-gray-100");

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex items-center rounded-lg border bg-white p-0.5 w-fit">
          <button onClick={() => switchMode("live")} className={tab(mode === "live")}>Активные</button>
          <button onClick={() => switchMode("inactive")} className={tab(mode === "inactive")}>Снятые</button>
        </div>
        <div className="flex items-center rounded-lg border bg-white p-0.5 w-fit">
          <button onClick={() => switchScope("all")} className={tab(scope === "all")}>Все объявления</button>
          <button onClick={() => switchScope("own")} className={tab(scope === "own")}>Наши объявления</button>
        </div>
      </div>
      <p className="mt-2 text-xs text-gray-400">
        {scope === "own"
          ? "Объявления агентства, опубликованные на Krisha.kz. Внутренняя база агентства — в разделе «Наши объекты»."
          : "Общая база рынка Krisha.kz."}
      </p>
      {scope === "own" && (
        <a href="https://krisha.kz/my/" target="_blank" rel="noreferrer"
          className="mt-2 inline-block text-sm font-medium text-blue-700 hover:underline">Открыть личный кабинет Krisha.kz</a>
      )}

      {notice && (
        <div className="mt-4 bg-green-50 text-green-800 rounded-xl border border-green-200 px-4 py-3 text-sm flex items-center justify-between gap-2">
          <span className="flex items-center gap-2"><CheckCircle2 className="w-4 h-4" />{notice}</span>
          <button onClick={() => setNotice("")} className="text-green-600 hover:text-green-800"><X className="w-4 h-4" /></button>
        </div>
      )}

      {dbNote && (
        <div className="mt-4 bg-amber-50 text-amber-800 rounded-xl border border-amber-200 px-4 py-3 text-sm">{dbNote}</div>
      )}

      {objectError && objectError.id === objectParam && !listedObject &&
        <p role="alert" className="mt-3 text-sm text-red-700">{objectError.message}</p>}
      {error && (
        <div className="mt-4 bg-red-50 text-red-700 rounded-xl border border-red-100 p-4 text-sm flex items-center justify-between gap-2">
          <span>{error}</span>
          <Button variant="outline" size="sm" onClick={() => setError("")}>Закрыть</Button>
        </div>
      )}

      {mode === "live" ? (
        <>
          <div className="mt-4"><FilterPanel onSearch={handleFiltersChange} initialFilters={filters} /></div>

          {loading ? (
            <div className="mt-6 bg-white rounded-xl shadow-sm border p-12 text-center text-gray-400">
              <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2" />
              Загружаем объявления с Krisha.kz…
            </div>
          ) : items.length === 0 ? (
            <div className="mt-6 bg-white rounded-xl shadow-sm border p-12 text-center text-gray-400">
              <Building2 className="w-10 h-10 mx-auto mb-3 opacity-40" />
              <p className="text-lg">Ничего не найдено</p>
              <p className="text-sm mt-1">Попробуйте изменить фильтры</p>
            </div>
          ) : (
            <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {items.map((o) => <ObjectCard key={o.krisha_id} o={o} onOpen={() => setSelected(o)} />)}
            </div>
          )}

          {!loading && items.length > 0 && (
            <Pagination page={page} totalPages={totalPages} pageNumbers={pageNumbers} onChange={(p) => { setLoading(true); setPage(p); }} />
          )}
        </>
      ) : (
        <>
          <div className="mt-4 flex items-center justify-between">
            <h2 className="text-lg font-semibold text-gray-800">
              Снятые с публикации: <span className="text-gray-500">{inactiveData?.total ?? 0}</span>
            </h2>
            <Button variant="outline" size="sm" onClick={() => { setInactiveLoading(true); setInactiveRefresh(value => value + 1); }}>
              <RefreshCw className="w-3.5 h-3.5 mr-1.5" /> Обновить
            </Button>
          </div>

          {inactiveLoading ? (
            <div className="mt-4 bg-white rounded-xl shadow-sm border p-12 text-center text-gray-400">
              <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2" />Загрузка…
            </div>
          ) : (inactiveData?.items.length ?? 0) === 0 ? (
            <div className="mt-4 bg-white rounded-xl shadow-sm border p-12 text-center text-gray-400">
              <Building2 className="w-10 h-10 mx-auto mb-3 opacity-40" />
              <p className="text-lg">Снятых объектов нет</p>
              <p className="text-sm mt-1">{scope === "own" ? "Своих снятых объявлений нет" : "Снятые появятся здесь после очередного обновления данных"}</p>
            </div>
          ) : (
            <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-4">
              {(inactiveData?.items || []).map((o) => <ObjectCard key={o.krisha_id} o={o} removed onOpen={() => setSelected(o)} />)}
            </div>
          )}

          {!inactiveLoading && (inactiveData?.items.length ?? 0) > 0 && (
            <Pagination page={inactivePage} totalPages={inactiveTotalPages} pageNumbers={inactivePageNumbers}
              onChange={(p) => { setInactiveLoading(true); setInactivePage(p); }} />
          )}
        </>
      )}

      {selected && (
        <KrishaObjectModal
          key={selected.krisha_id}
          item={selected}
          onClose={closeSelected}
          onSendToClient={() => setPicking(selected)}
          onCreateTask={() => setTaskFor(selected)}
        />
      )}
      {picking && (
        <SendToClientModal
          object={{ source: "krisha", krisha_id: picking.krisha_id, listing: picking as unknown as Record<string, unknown> }}
          onClose={() => setPicking(null)}
          onDone={done}
        />
      )}
      {taskFor && (
        <AssignTaskModal
          clientName={"Объект Krisha №" + taskFor.krisha_id}
          context={{ table: "objects", id: String(taskFor.krisha_id) }}
          krishaListing={taskFor}
          defaultTitle={"Объект Krisha №" + taskFor.krisha_id}
          defaultDescription={[taskFor.title, taskFor.address, taskFor.krisha_url].filter(Boolean).join("\n")}
          onClose={() => setTaskFor(null)}
        />
      )}
    </div>
  );
}
