"use client";

import { useState, useEffect, useCallback, useMemo, useRef, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import ConfirmDialog from "@/components/ConfirmDialog";
import { History, Search, UserPlus, PencilLine, Trash2, Loader2, ChevronDown, Square, CheckSquare, X } from "lucide-react";
import { useProfile, profileName, profileInitials } from "@/lib/profile-context";
import type { ActivityEntry } from "@/lib/activity";

const TABLE_LABELS: Record<string, string> = {
  clients_arenda: "Аренда",
  clients_prodaja: "Покупка",
  deals: "Сделки",
  owners: "Собственники",
  tasks: "Задачи",
};

const ACTION_BADGES: Record<string, string> = {
  create: "bg-green-100 text-green-700",
  update: "bg-blue-100 text-blue-700",
  delete: "bg-red-100 text-red-700",
};

const ACTION_LABELS: Record<string, string> = {
  create: "Создание",
  update: "Изменение",
  delete: "Удаление",
};

function formatDateTime(dateStr: string): string {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr || "";
  return d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function Details({ entry }: { entry: ActivityEntry }) {
  const changes = entry.changes || [];
  if (changes.length === 0) {
    return (
      <div className="mt-2 rounded-lg bg-gray-50 border border-gray-100 px-3 py-2">
        <p className="text-xs text-gray-400">Детали по этой записи недоступны</p>
      </div>
    );
  }
  return (
    <div className="mt-2 rounded-lg bg-gray-50 border border-gray-100 divide-y divide-gray-100 overflow-hidden">
      {changes.map(ch => (
        <div key={ch.field} className="px-3 py-2 flex flex-wrap items-baseline gap-x-1.5 text-xs">
          <span className="text-gray-400 w-28 shrink-0">{ch.label}:</span>
          {entry.action === "update" ? (
            <>
              <span className="text-gray-400 line-through">{ch.oldValue || "—"}</span>
              <span className="text-gray-500">→</span>
              <span className="font-medium text-gray-900">{ch.newValue || "—"}</span>
            </>
          ) : (
            <span className={entry.action === "delete" ? "font-medium text-red-700" : "font-medium text-gray-900"}>
              {entry.action === "delete" ? ch.oldValue : ch.newValue}
            </span>
          )}
        </div>
      ))}
    </div>
  );
}

export default function ActivityPage() {
  return (
    <Suspense>
      <ActivityContent />
    </Suspense>
  );
}

function ActivityContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { currentProfile, loading: profileLoading } = useProfile();
  const isAdmin = currentProfile?.role === "admin";
  const canView = isAdmin || currentProfile?.role === "manager";
  const notifTable = searchParams.get("table");
  const notifClient = searchParams.get("client");
  const activityQuery = notifTable && notifClient ? "?" + new URLSearchParams({
    client_table: notifTable, client_id: notifClient,
  }) : "";
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [loadedQuery, setLoadedQuery] = useState<string>();
  const loading = loadedQuery !== activityQuery;
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [tableFilter, setTableFilter] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<ActivityEntry | null>(null);
  const [expandedId, setExpandedId] = useState<number | null>(null);

  // Режим удаления
  const [deleteMode, setDeleteMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const dragRef = useRef(false);

  useEffect(() => {
    const up = () => { dragRef.current = false; };
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, []);

  const fetchEntries = useCallback((signal?: AbortSignal) => {
    fetch("/api/activity" + activityQuery, { signal })
      .then(res => res.json())
      .then(data => {
        if (signal?.aborted) return;
        if (Array.isArray(data)) { setEntries(data); setError(null); }
        else setError(data.error || "Не удалось загрузить журнал");
      })
      .catch(err => { if (!signal?.aborted) setError(err instanceof Error ? err.message : "Ошибка загрузки"); })
      .finally(() => { if (!signal?.aborted) setLoadedQuery(activityQuery); });
  }, [activityQuery]);

  useEffect(() => {
    if (!canView) return;
    const controller = new AbortController();
    fetchEntries(controller.signal);
    return () => controller.abort();
  }, [fetchEntries, canView]);

  const fromNotif = Boolean(activityQuery);
  const [lastNotifKey, setLastNotifKey] = useState<string | null>(null);
  if (fromNotif && activityQuery !== lastNotifKey && !loading) {
    setLastNotifKey(activityQuery);
    setTableFilter(notifTable ?? "");
    setSearchQuery("");
    setExpandedId(error ? null : entries[0]?.id ?? null);
  } else if (!fromNotif && lastNotifKey) {
    setLastNotifKey(null);
    setTableFilter("");
    setExpandedId(null);
  }

  const clearNotifFilter = () => {
    setTableFilter("");
    setSearchQuery("");
    setExpandedId(null);
    window.history.replaceState(null, "", "/activity");
  };

  // Журнал — только для админа (сотрудники видят историю в карточках)
  useEffect(() => {
    if (currentProfile && !canView) router.replace("/overview");
  }, [currentProfile, canView, router]);

  const handleDelete = async () => {
    if (!deleteTarget) return;
    try {
      const res = await fetch("/api/activity/" + deleteTarget.id, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Ошибка удаления");
      }
      setEntries(prev => prev.filter(e => e.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка удаления");
    }
  };

  const PAGE_SIZE = 50;
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);

  const filtered = useMemo(() => {
    let result = entries;
    if (tableFilter) result = result.filter(e => e.client_table === tableFilter);
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter(e =>
        e.client_name?.toLowerCase().includes(q) ||
        e.actor_name?.toLowerCase().includes(q) ||
        e.message?.toLowerCase().includes(q)
      );
    }
    return result;
  }, [entries, tableFilter, searchQuery]);

  const visibleEntries = filtered.slice(0, visibleCount);

  const actorName = currentProfile ? profileName(currentProfile) : "";

  const toggleSelect = (id: number) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const exitDeleteMode = () => {
    setDeleteMode(false);
    setSelectedIds(new Set());
  };

  const allVisibleSelected = filtered.length > 0 && filtered.every(e => selectedIds.has(e.id));
  const handleSelectAll = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allVisibleSelected) filtered.forEach(e => next.delete(e.id));
      else filtered.forEach(e => next.add(e.id));
      return next;
    });
  };

  const handleCardPointerDown = (e: React.PointerEvent, id: number) => {
    if (!deleteMode || e.button !== 0) return;
    e.preventDefault();
    dragRef.current = true;
    toggleSelect(id);
  };

  const handleCardPointerEnter = (id: number) => {
    if (!deleteMode || !dragRef.current) return;
    toggleSelect(id);
  };

  const handleCardContextMenu = (e: React.MouseEvent, id: number) => {
    if (!deleteMode) return;
    e.preventDefault();
    toggleSelect(id);
  };

  const handleBulkDelete = async () => {
    if (selectedIds.size === 0) return;
    setDeleting(true);
    try {
      const res = await fetch("/api/activity", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids: [...selectedIds] }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Ошибка удаления");
      }
      setEntries(prev => prev.filter(e => !selectedIds.has(e.id)));
      setExpandedId(null);
      exitDeleteMode();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка удаления");
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  if (!profileLoading && !canView) return currentProfile ? null : <p role="alert">Нет доступа к журналу</p>;

  return (
    <div className="max-w-4xl">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-gray-900 flex items-center gap-2">
          <History className="w-6 h-6 text-blue-600" />
          Журнал действий
        </h1>
        <p className="text-sm text-gray-500 mt-1">Все изменения по клиентам, сделкам и задачам: кто и что изменил</p>
      </div>

      {fromNotif && (
        <div className="mb-4 flex items-center justify-between gap-3 bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 text-sm text-blue-800">
          <span>Показана ветка из уведомления</span>
          <button onClick={clearNotifFilter} className="font-medium hover:underline shrink-0">Показать всё</button>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 mb-4 rounded-xl border bg-card p-3">
        <div className="relative min-w-0 basis-full sm:flex-1 sm:basis-0">
          <Input
            aria-label="Поиск по журналу"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Поиск по клиенту, сотруднику, действию..."
            className="pl-10 h-9 text-sm bg-white"
          />
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
        </div>
        <div className="flex gap-1.5 flex-wrap">
          {[{ value: "", label: "Все" }, ...Object.entries(TABLE_LABELS).map(([value, label]) => ({ value, label }))].map(opt => (
            <button
              key={opt.value}
              onClick={() => setTableFilter(opt.value)}
              aria-pressed={tableFilter === opt.value}
              className={
                "px-3 py-1.5 rounded-lg text-xs font-medium border transition-all " +
                (tableFilter === opt.value
                  ? "bg-blue-600 text-white border-blue-600 shadow-sm"
                  : "bg-white text-gray-600 border-gray-200 hover:border-gray-300 hover:bg-gray-50")
              }
            >
              {opt.label}
            </button>
          ))}
        </div>
        {isAdmin && (
          !deleteMode ? (
            <Button variant="outline" size="sm" onClick={() => { setDeleteMode(true); setSelectedIds(new Set()); setExpandedId(null); }} className="gap-1 text-gray-600 hover:text-red-700 shrink-0">
              <Trash2 className="w-4 h-4" />Удалить
            </Button>
          ) : (
            <>
              <Button variant="destructive" size="sm" onClick={() => setConfirmDelete(true)} disabled={selectedIds.size === 0 || deleting} className="gap-1 shrink-0">
                {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                Удалить ({selectedIds.size})
              </Button>
              <Button variant="ghost" size="sm" onClick={exitDeleteMode} className="gap-1 text-gray-500 shrink-0">
                <X className="w-4 h-4" />Отмена
              </Button>
            </>
          )
        )}
      </div>

      {deleteMode && (
        <div className="mb-4 flex items-center gap-2 text-xs text-gray-500 bg-blue-50/60 border border-blue-100 rounded-lg px-3 py-2">
          <CheckSquare className="w-4 h-4 text-blue-500 shrink-0" />
          <span className="flex-1">Режим удаления: зажмите левую кнопку и ведите по записям — выделить несколько, правый клик — выделить одну</span>
          <button onClick={handleSelectAll} className="font-medium text-blue-600 hover:text-blue-700">
            {allVisibleSelected ? "Снять выделение" : "Выделить все"} ({filtered.length})
          </button>
        </div>
      )}

      {loading && (
        <div className="bg-card rounded-xl border p-12 text-center">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-gray-400" />
          <p className="text-gray-500 mt-2">Загрузка журнала...</p>
        </div>
      )}
      {error && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 mb-4 text-sm text-red-700">
          Ошибка: {error}
          <button onClick={() => { setError(null); fetchEntries(); }} className="ml-3 underline text-red-600 hover:text-red-800">Повторить</button>
        </div>
      )}
      {!loading && !error && filtered.length === 0 && (
        <div className="bg-card rounded-xl border p-12 text-center text-gray-400">
          <History className="w-8 h-8 mx-auto mb-2 opacity-30" />
          <p className="text-sm">Записей в журнале пока нет</p>
        </div>
      )}

      {!loading && !error && filtered.length > 0 && (
        <div className="bg-card rounded-xl border divide-y divide-gray-100">
          {visibleEntries.map(e => {
            const initials = profileInitials(e.actor_name);
            const ActorIcon = e.action === "create" ? UserPlus : e.action === "delete" ? Trash2 : PencilLine;
            const isSelected = selectedIds.has(e.id);
            const isExpanded = expandedId === e.id;
            return (
              <div
                key={e.id}
                id={"activity-" + e.id}
                onClick={() => { if (deleteMode) toggleSelect(e.id); else setExpandedId(isExpanded ? null : e.id); }}
                onPointerDown={ev => handleCardPointerDown(ev, e.id)}
                onPointerEnter={() => handleCardPointerEnter(e.id)}
                onContextMenu={ev => handleCardContextMenu(ev, e.id)}
                className={
                  "flex items-start gap-3 px-4 py-3.5 cursor-pointer transition-colors select-none " +
                  (isSelected ? "bg-red-100 hover:bg-red-200" : deleteMode ? "hover:bg-red-100/50" : "hover:bg-gray-50")
                }
              >
                {deleteMode && (
                  <button
                    onClick={ev => { ev.stopPropagation(); toggleSelect(e.id); }}
                    className="mt-0.5 text-gray-500 hover:text-blue-600 transition-colors shrink-0"
                  >
                    {isSelected ? <CheckSquare className="w-4 h-4 text-red-500" /> : <Square className="w-4 h-4" />}
                  </button>
                )}
                <div className="w-9 h-9 rounded-full bg-gray-100 text-gray-600 flex items-center justify-center text-xs font-bold shrink-0">
                  {initials}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-gray-800">
                    <span className="font-medium">{e.actor_name || "Сотрудник"}</span>{" "}
                    <span className="text-gray-500">{e.message}</span>
                  </p>
                  <div className="flex flex-wrap items-center gap-2 mt-1">
                    <span className="text-xs text-gray-400">{formatDateTime(e.created_at)}</span>
                    <Badge className={"text-[10px] " + (ACTION_BADGES[e.action] || "bg-gray-100 text-gray-600")}>
                      <ActorIcon className="w-2.5 h-2.5 inline mr-0.5" />
                      {ACTION_LABELS[e.action] || e.action}
                    </Badge>
                    <span className="text-xs text-gray-500">
                      Клиент: <span className="font-medium text-gray-700">{e.client_name || "—"}</span>
                    </span>
                    <Badge className="text-[10px] bg-gray-100 text-gray-600">
                      {TABLE_LABELS[e.client_table] || e.client_table}
                    </Badge>
                  </div>
                  {isExpanded && <Details entry={e} />}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  {isAdmin && !deleteMode && (
                    <button
                      onClick={ev => { ev.stopPropagation(); setDeleteTarget(e); }}
                      title="Удалить из журнала"
                      className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                  <ChevronDown className={"w-4 h-4 text-gray-400 transition-transform shrink-0 " + (isExpanded ? "rotate-180" : "")} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {visibleCount < filtered.length && (
        <button
          type="button"
          onClick={() => setVisibleCount(c => c + PAGE_SIZE)}
          className="w-full mt-3 py-2.5 rounded-xl border bg-white text-sm font-medium text-blue-600 hover:bg-blue-50 transition-colors shadow-sm"
        >
          Показать ещё ({filtered.length - visibleCount} из {filtered.length})
        </button>
      )}

      {actorName ? (
        <p className="mt-4 text-xs text-gray-400">
          Вы: {actorName}. Все действия автоматически записываются в журнал. Нажмите на запись, чтобы увидеть детали.
        </p>
      ) : null}

      <ConfirmDialog
        open={!!deleteTarget}
        title="Удаление записи"
        message={deleteTarget ? "Удалить действие \"" + (deleteTarget.message || "") + "\" из журнала?" : ""}
        hint="Запись будет удалена без возможности восстановления."
        confirmLabel="Удалить"
        cancelLabel="Отмена"
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={confirmDelete}
        title="Удаление записей"
        message={`Удалить выбранные записи из журнала (${selectedIds.size})?`}
        hint="Записи будут удалены без возможности восстановления."
        confirmLabel="Удалить"
        cancelLabel="Отмена"
        onConfirm={handleBulkDelete}
        onCancel={() => setConfirmDelete(false)}
      />
    </div>
  );
}
