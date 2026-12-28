"use client";
import { useListState, useListScroll } from "@/lib/list-memory";
import { almatyDayBounds, dueDateLabel, dueTime, parseDueMs } from "@/lib/almaty";
import { listPages } from "@/lib/list-pages";

import { DataTable, TableFrame } from "@/components/ui/data-table";
import DatePicker from "@/components/DatePicker";
import { Select, SelectOption } from "@/components/ui/select";
import { useState, useEffect, useMemo, useCallback, useRef, Suspense } from "react";
import dynamic from "next/dynamic";
import { usePathname, useSearchParams } from "next/navigation";
import { useLinkedRecord } from "@/lib/use-linked-record";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Plus, Calendar, AlertCircle, ChevronDown, MoreHorizontal, Trash2, Edit3, Filter, Search, X, Loader2, Check, Square, CheckSquare, User } from "lucide-react";
import { type NewTaskData } from "@/components/AddTaskModal";
import { type EditableTask } from "@/components/EditTaskModal";
// Модалки задач — отдельными чанками: грузятся только при открытии
const AddTaskModalDyn = dynamic(() => import("@/components/AddTaskModal"), { ssr: false });
const EditTaskModalDyn = dynamic(() => import("@/components/EditTaskModal"), { ssr: false });
import AssigneePicker from "@/components/AssigneePicker";
import { useProfile, profileName, profileInitials, type Profile } from "@/lib/profile-context";
import ConfirmDialog from "@/components/ConfirmDialog";
import { parseTaskContext, taskContextLabel, taskContextOf, TASK_CONTEXT_KINDS, type TaskReference } from "@/lib/task-context";
import { LinkedRecordLink } from "@/components/LinkedCardNavigation";
import { taskContextHref } from "@/lib/linked-card";
import { isInactiveTask, TASK_STATUSES } from "@/lib/task-status";

interface Task extends TaskReference {
  id: number;
  title: string;
  client: string;
  description: string;
  created_date: string;
  due_date: string;
  priority: string;
  status: string;
  assignee_ids: number[];
  completed_at: string | null;
  created_at: string;
}

const PAGE_SIZE = 80;
interface PageStats {
  total: number;
  found: number;
  counts: Record<string, number>;
}
interface PageResponse extends PageStats {
  rows: { id: number; version: string; item: Task | null }[];
}

type TaskFormData = NewTaskData;

const priorityColors: Record<string, string> = {
  "Высокий": "text-red-600",
  "Средний": "text-amber-700",
  "Низкий": "text-gray-500",
};

const statusColors: Record<string, string> = {
  "Новая": "bg-sky-50 text-sky-700",
  "Отменена": "bg-gray-100 text-gray-600",
  "В работе": "bg-green-50 text-green-700",
  "Запланировано": "bg-gray-100 text-gray-700",
  "Просрочено": "bg-red-50 text-red-700",
  "Завершено": "bg-blue-50 text-blue-600",
};

const avatarColors: Record<string, string> = {
  blue: "bg-blue-100 text-blue-600",
  green: "bg-green-100 text-green-600",
  purple: "bg-purple-100 text-purple-600",
  red: "bg-red-100 text-red-600",
  orange: "bg-orange-100 text-orange-600",
  teal: "bg-teal-100 text-teal-600",
  pink: "bg-pink-100 text-pink-600",
};

function parseFlexibleDate(s: string): number {
  return parseDueMs(s) ?? NaN;
}

function formatDisplay(s: string): string {
  return [dueDateLabel(s, true), dueTime(s)].filter(Boolean).join(" ");
}

function isTaskOverdue(t: Task): boolean {
  if (isInactiveTask(t.status) || !t.due_date) return false;
  const due = parseFlexibleDate(t.due_date);
  return !isNaN(due) && due < Date.now();
}

function AvatarCircle({ profile }: { profile: Profile }) {
  const name = profileName(profile);
  const color = avatarColors[profile.avatar_color || "blue"] || avatarColors.blue;
  return (
    <span className={"flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold ring-2 ring-white " + color}>
      {profileInitials(name)}
    </span>
  );
}

function AssigneeStack({ assigneeIds, profileMap }: { assigneeIds: number[]; profileMap: Map<number, Profile> }) {
  const profiles = assigneeIds.map(id => profileMap.get(id)).filter(Boolean) as Profile[];
  if (profiles.length === 0) {
    return <span className="text-xs text-gray-400">Не назначен</span>;
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="-mx-1 inline-flex items-center gap-1.5 rounded-md px-1 text-xs text-gray-600 transition-colors outline-none hover:text-gray-900 focus-visible:ring-2 focus-visible:ring-blue-400">
        {profiles.length === 1 ? (
          <>
            <AvatarCircle profile={profiles[0]} />
            <span className="font-medium">{profileName(profiles[0])}</span>
          </>
        ) : (
          <span className="flex -space-x-2">
            {profiles.slice(0, 2).map(p => <AvatarCircle key={p.id} profile={p} />)}
            {profiles.length> 2 && (
              <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gray-200 text-[10px] font-bold text-gray-600 ring-2 ring-white">
                +{profiles.length - 2}
              </span>
            )}
          </span>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-52">
        <p className="px-3 pt-1.5 pb-1 text-[10px] font-semibold tracking-wide text-gray-400 uppercase">Исполнители</p>
        {profiles.map(p => (
          <div key={p.id} className="flex items-center gap-2 px-3 py-1.5">
            <AvatarCircle profile={p} />
            <span className="text-xs font-medium text-gray-700">{profileName(p)}</span>
          </div>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function TasksContent() {
  const { currentProfile, allProfiles } = useProfile();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);
  const [editTask, setEditTask] = useState<EditableTask | null>(null);

  const [searchQuery, setSearchQuery] = useListState("tasks.searchQuery", "");
  const [filterPriority, setFilterPriority] = useListState("tasks.filterPriority", "");
  const [filterStatus, setFilterStatus] = useListState("tasks.filterStatus", "");
  const [filterContext, setFilterContext] = useListState("tasks.filterContext", "");
  const [filterAssignees, setFilterAssignees] = useListState<number[]>("tasks.filterAssignees", []);
  const [showMineOnly, setShowMineOnly] = useListState("tasks.showMineOnly", false);
  const [filterDueDate, setFilterDueDate] = useListState("tasks.filterDueDate", "");
  const [filterCreatedFrom, setFilterCreatedFrom] = useListState("tasks.filterCreatedFrom", "");
  const [filterCreatedTo, setFilterCreatedTo] = useListState("tasks.filterCreatedTo", "");
  const [showFilters, setShowFilters] = useListState("tasks.showFilters", false);
  const [showCompleted, setShowCompleted] = useListState("tasks.showCompleted", false);

  const [stats, setStats] = useState<PageStats | null>(null);
  const [loadedKey, setLoadedKey] = useState("");
  const versions = useRef(new Map<number, { version: string; item: Task }>());

  const [deleteMode, setDeleteMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleteTask, setDeleteTask] = useState<Task | null>(null);
  const [deleting, setDeleting] = useState(false);

  const pathname = usePathname();
  const searchParams = useSearchParams();
  const context = parseTaskContext(searchParams.get("entity_table"), searchParams.get("entity_id"));
  const contextQuery = context ? "?" + new URLSearchParams({ entity_table: context.table, entity_id: context.id }) : "";
  const viewParam = searchParams.get("view");
  const [lastViewParam, setLastViewParam] = useState<string | null>(null);
  const { record: target, error: linkError } = useLinkedRecord<Task>(
    viewParam ? "/api/tasks?id=" + encodeURIComponent(viewParam) : null,
    tasks.find(task => String(task.id) === viewParam),
  );
  if (viewParam && viewParam !== lastViewParam && target) {
    setLastViewParam(viewParam);
    setEditTask(target);
  } else if (!viewParam && lastViewParam) {
    setLastViewParam(null);
    setEditTask(null);
  }
  const clearViewParam = useCallback(() => {
    if (!searchParams.has("view")) return;
    const params = new URLSearchParams(searchParams.toString());
    params.delete("view");
    const qs = params.toString();
    window.history.replaceState(null, "", pathname + (qs ? "?" + qs : ""));
  }, [searchParams, pathname]);
  const dragRef = useRef(false);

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
    toggleSelect(id);
  };

  const handleRowPointerDown = (e: React.PointerEvent, id: number) => {
    if (!deleteMode || e.pointerType !== "mouse" || e.button !== 0) return;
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

  const profileMap = useMemo(() => {
    const m = new Map<number, Profile>();
    allProfiles.forEach(p => m.set(p.id, p));
    return m;
  }, [allProfiles]);

  const selectedStatus = filterStatus || (showCompleted ? "Завершено" : "");
  const params = new URLSearchParams(contextQuery);
  params.set("page", "1");
  if (searchQuery) {
    params.set("q", searchQuery);
    for (const profile of allProfiles) {
      if (profileName(profile).toLowerCase().includes(searchQuery.toLowerCase())) params.append("match", String(profile.id));
    }
  }
  if (filterPriority) params.set("priority", filterPriority);
  if (filterContext) params.set("kind", filterContext);
  if (selectedStatus) params.set("status", selectedStatus);
  if (filterDueDate) params.set("due", filterDueDate);
  if (filterCreatedFrom) params.set("from", filterCreatedFrom);
  if (filterCreatedTo) params.set("to", filterCreatedTo);
  if (showMineOnly && currentProfile) params.set("mine", String(currentProfile.id));
  for (const id of filterAssignees) params.append("assignee", String(id));
  const filtersKey = params.toString();
  const [position, setPosition] = useListState("tasks.page", { filtersKey, offset: 0 });
  const offset = position.filtersKey === filtersKey ? position.offset : 0;
  if (position.filtersKey !== filtersKey) setPosition({ filtersKey, offset: 0 });
  const queryKey = filtersKey + "&offset=" + offset;
  const [selectionKey, setSelectionKey] = useState(queryKey);
  if (selectionKey !== queryKey) {
    setSelectionKey(queryKey);
    setSelectedIds(new Set());
    setConfirmDelete(false);
    setDeleteTask(null);
  }
  const busy = loading || (loadedKey !== queryKey && !error);
  const scrollRef = useListScroll("tasks.scroll", !busy && loadedKey === queryKey);

  const taskRequest = useRef<AbortController | null>(null);
  const changing = useRef(new Set<number>());
  const fetchTasks = useCallback(() => {
    taskRequest.current?.abort();
    const controller = new AbortController();
    taskRequest.current = controller;
    const { signal } = controller;
    const known = versions.current;
    const headers = new Headers();
    if (known.size) headers.set("X-Task-Versions", Array.from(known, ([id, row]) => id + ":" + row.version).join(","));
    return fetch("/api/tasks?" + queryKey, { signal, headers })
      .then(async response => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload?.error || "Не удалось загрузить список");
        // До применения миграции фильтруем все доступные страницы по старой схеме.
        const legacy = payload.legacy ? await listPages<Task>("/api/tasks", signal) : null;
        if (signal.aborted) return;
        const next = new Map<number, { version: string; item: Task }>();
        const page = payload as PageResponse;
        if (!legacy && offset && offset >= page.found) {
          setPosition({ filtersKey, offset: Math.max(0, Math.ceil(page.found / PAGE_SIZE) - 1) * PAGE_SIZE });
          return;
        }
        const contextParams = new URLSearchParams(contextQuery);
        const data = legacy?.filter(task => {
          if (!contextQuery) return true;
          const ref = taskContextOf(task);
          return !!ref && ref.table === contextParams.get("entity_table") && ref.id === contextParams.get("entity_id");
        }) ?? page.rows.map(row => {
          const item = row.item ?? known.get(row.id)?.item;
          if (!item) throw new Error("Список изменился. Обновите страницу.");
          next.set(row.id, { version: row.version, item });
          return item;
        });
        versions.current = next;
        setStats(legacy ? null : { total: page.total, found: page.found, counts: page.counts });
        setLoadedKey(queryKey);
        const pending = new Set(changing.current);
        setTasks(previous => {
          if (!pending.size) return data;
          const local = new Map(previous.map(row => [row.id, row]));
          return data.map(row => pending.has(row.id) ? local.get(row.id) ?? row : row);
        });
        setError(null);
      })
      .catch(err => { if (!signal.aborted) setError(err instanceof Error ? err.message : "Ошибка загрузки"); })
      .finally(() => { if (!signal.aborted) setLoading(false); });
  }, [contextQuery, filtersKey, offset, queryKey, setPosition]);

  const refresh = useRef(fetchTasks);
  useEffect(() => {
    refresh.current = fetchTasks;
    const refreshVisible = () => { if (!document.hidden) void fetchTasks(); };
    const delay = setTimeout(fetchTasks, searchQuery ? 250 : 0);
    const timer = setInterval(refreshVisible, 60000);
    document.addEventListener("visibilitychange", refreshVisible);
    window.addEventListener("crm-task-created", refreshVisible);
    return () => {
      clearTimeout(delay);
      document.removeEventListener("visibilitychange", refreshVisible);
      window.removeEventListener("crm-task-created", refreshVisible);
      clearInterval(timer);
      taskRequest.current?.abort();
    };
  }, [fetchTasks, searchQuery]);

  const filtered = useMemo(() => {
    if (loadedKey !== queryKey) return [];
    if (stats) return tasks;
    let result = tasks;
    if (searchQuery) {
      const q = searchQuery.toLowerCase();
      result = result.filter(t =>
        t.title?.toLowerCase().includes(q) ||
        t.client?.toLowerCase().includes(q) ||
        t.description?.toLowerCase().includes(q) ||
        t.assignee_ids.some(id => profileName(profileMap.get(id) ?? null)?.toLowerCase().includes(q))
      );
    }
    if (filterPriority) result = result.filter(t => t.priority === filterPriority);
    if (filterContext) result = result.filter(t => {
      const ref = taskContextOf(t);
      return ref && taskContextLabel(ref) === filterContext;
    });
    if (filterAssignees.length> 0) result = result.filter(t => t.assignee_ids.some(id => filterAssignees.includes(id)));
    // Галочка «Мои задачи»: сначала свои — назначенные текущему профилю
    if (showMineOnly && currentProfile?.id) result = result.filter(t => t.assignee_ids.includes(currentProfile.id));
    if (filterDueDate) {
      const { start: startOfDay } = almatyDayBounds();
      const day = new Date(startOfDay + 12 * 3600000).getUTCDay();
      const startOfWeek = startOfDay - ((day + 6) % 7) * 86400000;
      result = result.filter(t => {
        const due = parseFlexibleDate(t.due_date);
        if (isNaN(due)) return filterDueDate === "no-date";
        if (filterDueDate === "no-date") return false;
        if (filterDueDate === "today") return due>= startOfDay && due < startOfDay + 86400000;
        if (filterDueDate === "tomorrow") return due>= startOfDay + 86400000 && due < startOfDay + 2 * 86400000;
        if (filterDueDate === "this-week") return due>= startOfWeek && due < startOfWeek + 7 * 86400000;
        return true;
      });
    }
    if (filterCreatedFrom) {
      const from = new Date(filterCreatedFrom + "T00:00:00+05:00").getTime();
      result = result.filter(t => {
        const c = parseFlexibleDate(t.created_date || t.created_at);
        return !isNaN(c) && c>= from;
      });
    }
    if (filterCreatedTo) {
      const to = new Date(filterCreatedTo + "T23:59:59.999+05:00").getTime();
      result = result.filter(t => {
        const c = parseFlexibleDate(t.created_date || t.created_at);
        return !isNaN(c) && c <= to;
      });
    }
    if (filterStatus) {
      if (filterStatus === "Просрочено") {
        result = result.filter(isTaskOverdue);
      } else {
        result = result.filter(t => t.status === filterStatus);
      }
    } else if (showCompleted) {
      result = result.filter(t => t.status === "Завершено");
    } else {
      result = result.filter(t => !isInactiveTask(t.status));
    }
    return result;
  }, [loadedKey, queryKey, stats, tasks, searchQuery, filterPriority, filterStatus, filterContext, filterAssignees, profileMap, showCompleted, filterDueDate, filterCreatedFrom, filterCreatedTo, showMineOnly, currentProfile]);

  const [confirmComplete, setConfirmComplete] = useState<{ id: number; currentStatus: string } | null>(null);

  const toggleStatus = (id: number, currentStatus: string) => {
    if (currentStatus !== "Завершено") {
      setConfirmComplete({ id, currentStatus });
    } else {
      doToggleStatus(id, currentStatus);
    }
  };

  const doToggleStatus = async (id: number, currentStatus: string) => {
    setConfirmComplete(null);
    const original = tasks.find(row => row.id === id);
    if (!original || changing.current.has(id) || original.status !== currentStatus) return;
    changing.current.add(id);
    taskRequest.current?.abort();
    setActionError(null);
    const newStatus = currentStatus === "Завершено" ? "В работе" : "Завершено";
    setTasks(prev => prev.map(t => t.id === id ? { ...t, status: newStatus, completed_at: newStatus === "Завершено" ? new Date().toISOString() : null } : t));
    try {
      const res = await fetch("/api/tasks/" + id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: newStatus }) });
      const updated = await res.json();
      if (!res.ok) throw new Error(updated.error || "Не удалось изменить статус задачи");
      setTasks(prev => prev.map(t => t.id === updated.id ? updated : t));
    } catch (err) {
      setTasks(prev => prev.map(t => t.id === id ? { ...t, status: original.status, completed_at: original.completed_at } : t));
      setActionError(err instanceof Error ? err.message : "Не удалось изменить статус задачи");
    } finally {
      changing.current.delete(id);
      void refresh.current();
    }
  };

  const handleAdd = async (t: TaskFormData) => {
    const res = await fetch("/api/tasks", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(t) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Не удалось создать задачу");
    if (offset) setPosition({ filtersKey, offset: 0 });
    else void fetchTasks();
  };

  const handleEdit = async (t: EditableTask) => {
    const res = await fetch("/api/tasks/" + t.id, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(t) });
    const data = await res.json();
    if (!res.ok) {
      if (res.status === 409) fetchTasks();
      throw new Error(data.error || "Не удалось сохранить задачу");
    }
    setTasks(rows => rows.map(row => row.id === data.id ? data : row));
    fetchTasks();
  };

  const handleDelete = async (id: number) => {
    try {
      const res = await fetch("/api/tasks/" + id, { method: "DELETE" });
      if (res.ok) { setTasks(prev => prev.filter(t => t.id !== id)); void refresh.current(); }
      else setActionError("Не удалось удалить задачу");
    } catch {
      setActionError("Не удалось удалить задачу");
    }
  };

  const found = stats?.found ?? filtered.length;
  const total = stats?.total ?? tasks.length;
  const visibleRows = stats ? filtered : filtered.slice(offset, offset + PAGE_SIZE);
  if (!stats && loadedKey === queryKey && offset && offset >= found) {
    setPosition({ filtersKey, offset: Math.max(0, Math.ceil(found / PAGE_SIZE) - 1) * PAGE_SIZE });
  }
  const selectedRows = visibleRows.filter(task => selectedIds.has(task.id));
  if (selectedRows.length !== selectedIds.size) {
    setSelectedIds(new Set(selectedRows.map(task => task.id)));
    setConfirmDelete(false);
  }
  const allVisibleSelected = visibleRows.length > 0 && visibleRows.every(t => selectedIds.has(t.id));
  const handleSelectAll = () => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (allVisibleSelected) visibleRows.forEach(t => next.delete(t.id));
      else visibleRows.forEach(t => next.add(t.id));
      return next;
    });
  };

  const handleBulkDelete = async () => {
    if (!selectedRows.length || selectedRows.length !== selectedIds.size || deleting) return;
    setDeleting(true);
    try {
      const res = await fetch("/api/tasks", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: selectedRows.map(task => task.id) }) });
      if (res.ok) {
        taskRequest.current?.abort();
        setTasks(prev => prev.filter(t => !selectedIds.has(t.id)));
        exitDeleteMode();
        void refresh.current();
      } else {
        setActionError("Не удалось удалить задачи");
      }
    } catch {
      setActionError("Не удалось удалить задачи");
    } finally {
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  const overdueCount = stats?.counts["Просрочено"] ?? tasks.filter(isTaskOverdue).length;
  const activeCount = stats?.counts[""] ?? tasks.filter(t => !isInactiveTask(t.status)).length;
  const statusOptions = [
    { value: "", label: "Активные задачи", count: activeCount },
    { value: "Просрочено", label: "Просрочено", count: overdueCount },
    ...TASK_STATUSES.map(status => ({ value: status, label: status, count: stats?.counts[status] ?? tasks.filter(t => t.status === status).length })),
  ];
  const currentStatus = statusOptions.find(option => option.value === selectedStatus) ?? statusOptions[0];

  const selectStatus = (status: string) => {
    setShowCompleted(status === "Завершено");
    setFilterStatus(status === "Завершено" ? "" : status);
  };
  const openEditTask = (task: Task) => setEditTask(task);
  const hasAdvancedFilters = !!(filterPriority || filterContext || filterAssignees.length || filterDueDate || filterCreatedFrom || filterCreatedTo);

  const dueLabels: Record<string, string> = { today: "Сегодня", tomorrow: "Завтра", "this-week": "На этой неделе", "no-date": "Без срока" };
  const chips = [
    { label: searchQuery && "Поиск «" + searchQuery + "»", remove: () => setSearchQuery("") },
    { label: filterPriority, remove: () => setFilterPriority("") },
    { label: filterContext, remove: () => setFilterContext("") },
    { label: dueLabels[filterDueDate], remove: () => setFilterDueDate("") },
    { label: filterCreatedFrom && "Создана с " + formatDisplay(filterCreatedFrom), remove: () => setFilterCreatedFrom("") },
    { label: filterCreatedTo && "Создана до " + formatDisplay(filterCreatedTo), remove: () => setFilterCreatedTo("") },
    ...filterAssignees.map(id => ({ label: profileName(profileMap.get(id)) || "Сотрудник №" + id, remove: () => setFilterAssignees(ids => ids.filter(value => value !== id)) })),
  ].filter(chip => chip.label);
  const hasFilters = !!(showCompleted || searchQuery || filterPriority || filterStatus || filterContext || filterAssignees.length> 0 || filterDueDate || filterCreatedFrom || filterCreatedTo || showMineOnly);
  const resetFilters = () => { setShowCompleted(false); setSearchQuery(""); setFilterPriority(""); setFilterStatus(""); setFilterContext(""); setFilterAssignees([]); setFilterDueDate(""); setFilterCreatedFrom(""); setFilterCreatedTo(""); setShowMineOnly(false); };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight text-gray-900">Задачи</h1>
          {overdueCount > 0 && (
            <button type="button" onClick={() => selectStatus(selectedStatus === "Просрочено" ? "" : "Просрочено")} aria-pressed={selectedStatus === "Просрочено"} className="inline-flex items-center gap-1.5 rounded-full bg-red-50 px-2.5 py-1 text-xs font-medium text-red-700 transition-colors hover:bg-red-100 focus-visible:ring-2 focus-visible:ring-red-500">
              <AlertCircle className="size-3.5" /> Просрочено {overdueCount}
            </button>
          )}
        </div>
        <Button variant="blue" className="gap-2" onClick={() => setShowAdd(true)}>
          <Plus className="w-4 h-4" />Новая задача
        </Button>
      </div>

      {context && <div className="mb-3 flex items-center gap-3 text-sm">
        <span>Задачи карточки · {taskContextLabel(context)} №{context.id}</span>
        <Button variant="ghost" size="sm" onClick={() => window.history.replaceState(null, "", pathname)}>Сбросить связь</Button>
      </div>}
      <div className="crm-toolbar mb-3">
        <div className="relative min-w-[min(100%,13rem)] flex-1">
          <Input aria-label="Поиск задач" value={searchQuery} onChange={e => setSearchQuery(e.target.value)} placeholder="Поиск задач..." className="h-9 bg-card pl-10 text-sm" />
          <Search aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500" />
        </div>
        <DropdownMenu>
          <DropdownMenuTrigger aria-label="Фильтр по статусу задачи" className={"flex h-9 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors focus-visible:ring-2 focus-visible:ring-blue-500 " + (selectedStatus ? "border-blue-200 bg-blue-50 text-blue-700" : "border-gray-200 bg-card text-gray-700 hover:bg-gray-50")}>
            {selectedStatus && <span className={"flex size-3 items-center justify-center rounded-full " + (statusColors[selectedStatus] || "text-gray-500")}><span className="size-2 rounded-full bg-current" /></span>}
            <span>{currentStatus.label}</span>
            <span className="rounded-md bg-gray-100 px-1.5 py-0.5 text-xs font-semibold tabular-nums text-gray-700">{currentStatus.count}</span>
            <ChevronDown className="size-3.5 text-gray-500" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-64 max-w-[calc(100vw-1.5rem)]">
            {statusOptions.map(option => (
              <DropdownMenuItem key={option.value} onClick={() => selectStatus(option.value)} className={selectedStatus === option.value ? "bg-blue-50 font-medium text-blue-700" : ""}>
                <span className={"grid w-4 shrink-0 place-items-center " + (selectedStatus === option.value ? "" : statusColors[option.value] || "")}>
                  {selectedStatus === option.value ? <Check className="size-4" /> : option.value && <span className="size-2 rounded-full bg-current" />}
                </span>
                <span className="flex-1">{option.label}</span>
                <span className="rounded-md bg-gray-100 px-2 py-0.5 text-xs font-semibold tabular-nums text-gray-700">{option.count}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <Button variant="outline" size="lg" aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)} className={"gap-1.5 " + (showFilters || hasAdvancedFilters ? "border-blue-200 bg-blue-50 text-blue-700" : "")}><Filter className="size-4" />Фильтры{hasAdvancedFilters && <span className="size-2 rounded-full bg-blue-500" />}</Button>
        <Button variant="outline" size="lg" aria-pressed={showCompleted} onClick={() => selectStatus(showCompleted ? "" : "Завершено")} className={"gap-1.5 " + (showCompleted ? "border-blue-200 bg-blue-50 text-blue-700" : "")}>
          <CheckSquare className="size-4" />Архив
        </Button>
        <Button variant="outline" size="lg" aria-pressed={showMineOnly} onClick={() => setShowMineOnly(!showMineOnly)} className={"gap-1.5 " + (showMineOnly ? "border-blue-200 bg-blue-50 text-blue-700" : "")} title="Показать только задачи, назначенные мне">
          <User className="w-4 h-4" />Мои задачи
        </Button>
        {!deleteMode ? (
          <Button variant="ghost" size="icon-lg" onClick={() => { setDeleteMode(true); setSelectedIds(new Set()); }} aria-label="Выбрать задачи для удаления" title="Удалить задачи" className="text-gray-500 hover:bg-red-50 hover:text-red-600">
            <Trash2 className="size-4" />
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
        )}
      </div>

      {hasFilters && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-xs">
          {chips.map(({ label, remove }, index) => (
            <button key={label + index} onClick={remove} className="inline-flex max-w-full items-center gap-1 rounded-md bg-blue-50 px-2 py-1 text-blue-700 [overflow-wrap:anywhere]" aria-label={"Убрать фильтр " + label}>
              {label}<X className="size-3" />
            </button>
          ))}
          <button onClick={resetFilters} className="text-blue-600 hover:underline">Сбросить всё</button>
        </div>
      )}
      {deleteMode && (
        <div className="mb-4 flex items-center gap-2 text-xs text-gray-500 bg-blue-50/60 border border-blue-100 rounded-lg px-3 py-2">
          <CheckSquare className="w-4 h-4 text-blue-500 shrink-0" />
          <div>
            Выберите задачи флажками. При смене страницы или фильтров выделение сбросится.
            {visibleRows.length > 0 && (
              <button onClick={handleSelectAll} className="block font-medium text-blue-700 md:hidden">
                {allVisibleSelected ? "Снять выделение" : "Выбрать всю страницу"}
              </button>
            )}
          </div>
        </div>
      )}

      {showFilters && (
        <div className="mb-4 p-3 crm-panel space-y-3">
          <label className="flex items-center gap-3 text-sm">
            Связанная сущность
            <Select aria-label="Связанная сущность" className="h-8 w-auto" value={filterContext} onChange={setFilterContext}>
              <SelectOption value="">Все</SelectOption>{TASK_CONTEXT_KINDS.map(kind => <SelectOption key={kind}>{kind}</SelectOption>)}
            </Select>
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Приоритет</span>
            <div className="flex flex-wrap gap-1.5">
              {[{ value: "", label: "Все" }, { value: "Высокий", label: "Высокий" }, { value: "Средний", label: "Средний" }, { value: "Низкий", label: "Низкий" }].map(opt => (
                <button key={opt.value} onClick={() => setFilterPriority(opt.value)}
                  className={"px-3 py-1.5 rounded-full text-xs font-medium border transition-all " + (filterPriority === opt.value ? "bg-blue-600 text-white border-blue-600 shadow-sm" : "bg-white text-gray-600 border-gray-200 hover:border-gray-300 hover:bg-gray-50")}
>{opt.label}{filterPriority === opt.value && <Check className="w-3 h-3 inline ml-1" />}</button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Ответственные</span>
            <div className="w-64">
              <AssigneePicker value={filterAssignees} onChange={setFilterAssignees} placeholder="Все" />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Срок</span>
            <div className="flex flex-wrap gap-1.5">
              {[{ value: "", label: "Все" }, { value: "today", label: "Сегодня" }, { value: "tomorrow", label: "Завтра" }, { value: "this-week", label: "На этой неделе" }, { value: "no-date", label: "Без срока" }].map(opt => (
                <button key={opt.value} onClick={() => setFilterDueDate(opt.value)}
                  className={"px-3 py-1.5 rounded-full text-xs font-medium border transition-all " + (filterDueDate === opt.value ? "bg-blue-600 text-white border-blue-600 shadow-sm" : "bg-white text-gray-600 border-gray-200 hover:border-gray-300 hover:bg-gray-50")}
>{opt.label}{filterDueDate === opt.value && <Check className="w-3 h-3 inline ml-1" />}</button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-xs font-semibold text-gray-500 uppercase tracking-wider">Создана</span>
            <div className="flex flex-wrap items-center gap-2">
              <DatePicker aria-label="Дата создания от" value={filterCreatedFrom} onChange={setFilterCreatedFrom} className="w-36 h-8" />
              <span className="text-xs text-gray-400">—</span>
              <DatePicker aria-label="Дата создания до" value={filterCreatedTo} onChange={setFilterCreatedTo} className="w-36 h-8" />
            </div>
          </div>

        </div>
      )}



      {busy && <div className="crm-panel p-12 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-gray-400" /><p className="text-gray-500 mt-2">Загрузка задач...</p></div>}
      {error && <div className="bg-red-50 border border-red-200 rounded-xl p-4 mb-4 text-sm text-red-700">Ошибка: {error}<button onClick={() => { setLoading(!tasks.length); setError(null); void fetchTasks(); }} className="ml-3 underline text-red-600 hover:text-red-800">Повторить</button></div>}
      {actionError && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4 mb-4 text-sm text-red-700 flex items-center justify-between">
          <span>Ошибка: {actionError}</span>
          <button onClick={() => setActionError(null)} className="text-red-400 hover:text-red-600 text-lg leading-none px-1">×</button>
        </div>
      )}

      {linkError && <p role="alert" className="mb-3 text-sm text-red-600">{linkError}</p>}
      {!busy && loadedKey === queryKey && (
        <TableFrame scrollRef={scrollRef} scrollClassName="max-h-[calc(100dvh-215px)]" footer={
            <div className="flex flex-wrap items-center justify-between gap-2 border-t bg-card px-4 py-3 text-xs text-gray-600">
              <span>Найдено: {found} из {total} задач</span>
              {found > PAGE_SIZE && (
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" disabled={!offset} onClick={() => setPosition({ filtersKey, offset: offset - PAGE_SIZE })}>Назад</Button>
                  <span>{offset + 1}–{offset + visibleRows.length} из {found}</span>
                  <Button size="sm" variant="outline" disabled={offset + PAGE_SIZE >= found} onClick={() => setPosition({ filtersKey, offset: offset + PAGE_SIZE })}>Далее</Button>
                </div>
              )}
            </div>
          }>
          <DataTable className="max-md:block max-md:[&_tbody]:block max-md:[&_colgroup]:hidden max-md:[&_thead]:hidden md:table-fixed md:min-w-[780px] text-left [&_thead_th]:text-xs [&_thead_th]:normal-case [&_thead_th]:tracking-normal">
            <colgroup>
              <col className="w-12" />
              <col />
              <col className="w-[19%]" />
              <col className="w-[19%]" />
              <col className="w-[12%]" />
              <col className="w-[15%]" />
              <col className="w-12" />
            </colgroup>
            <thead>
              <tr>
                <th scope="col" aria-label="Завершение задачи" />
                <th scope="col">Задача</th>
                <th scope="col">Исполнитель</th>
                <th scope="col">Срок</th>
                <th scope="col">Приоритет</th>
                <th scope="col">Статус</th>
                <th scope="col" aria-label="Действия" className="text-center">
                  {deleteMode && (
                    <button onClick={handleSelectAll} className="text-gray-500 hover:text-blue-600 transition-colors" aria-label={allVisibleSelected ? "Снять выделение" : "Выделить все"} title={allVisibleSelected ? "Снять выделение" : "Выделить все"}>
                      {allVisibleSelected ? <CheckSquare className="w-4 h-4 text-blue-600" /> : <Square className="w-4 h-4" />}
                    </button>
                  )}
                </th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-6 py-16 text-center text-gray-400">
                    <p className="text-lg">Нет задач</p>
                    <p className="text-sm mt-1">{!hasFilters ? "Нажмите «Новая задача»" : "Попробуйте изменить фильтры"}</p>
                    {hasFilters && <button onClick={resetFilters} className="mt-2 text-blue-500 hover:text-blue-600 text-sm">Сбросить фильтры</button>}
                  </td>
                </tr>
              )}
                  {visibleRows.map(t => {
                    const overdue = isTaskOverdue(t);
                    const displayStatus = t.status === "Завершено" ? "Завершено" : overdue ? "Просрочено" : t.status;
                    const linkedContext = taskContextOf(t);
                    return (
                      <tr
                        key={t.id}
                        onContextMenu={e => handleRowContextMenu(e, t.id)}
                        onPointerDown={e => handleRowPointerDown(e, t.id)}
                        onPointerEnter={() => handleRowPointerEnter(t.id)}
                        className={
                          (deleteMode ? "cursor-pointer " : "") +
                          (selectedIds.has(t.id) ? "bg-red-50 hover:bg-red-100 " : deleteMode ? "hover:bg-red-50 " : "hover:bg-gray-50 ") +
                          "group max-md:relative max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-x-3 max-md:gap-y-2 max-md:p-3 max-md:[&>td]:p-0 max-md:[&>td]:max-w-full max-md:[&>td]:[overflow-wrap:anywhere]"
                        }
>
                        <td className="px-2 max-md:absolute max-md:left-2 max-md:top-2">
                          {!deleteMode && (
                            <button
                              onClick={() => toggleStatus(t.id, t.status)}
                              disabled={t.status === "Отменена"}
                              title={t.status === "Отменена" ? "Задача отменена" : t.status === "Завершено" ? "Вернуть в работу" : "Завершить"}
                              aria-label={t.status === "Отменена" ? "Задача отменена" : t.status === "Завершено" ? "Вернуть в работу" : "Завершить задачу"}
                              className={"group/complete mx-auto flex size-8 items-center justify-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-blue-500 disabled:opacity-40 " + (t.status === "Завершено" ? "text-blue-600" : "text-gray-400 hover:text-blue-600")}
>
                              <span className={"flex size-5 items-center justify-center rounded-full border transition-colors " + (t.status === "Завершено" ? "border-blue-600 bg-blue-600 text-white" : "border-gray-300 group-hover/complete:border-blue-500")}>
                                <Check className={"size-3.5 " + (t.status === "Завершено" ? "" : "opacity-0 group-hover/complete:opacity-100")} />
                              </span>
                            </button>
                          )}
                        </td>
                        <td className="text-left min-w-0 max-md:mx-9 max-md:w-[calc(100%-4.5rem)] max-md:min-h-7">
                          <button type="button" disabled={deleteMode} onClick={() => openEditTask(t)} className={"max-w-full break-words text-left text-sm font-semibold leading-5 outline-none hover:text-blue-600 focus-visible:underline disabled:pointer-events-none " + (t.status === "Завершено" ? "text-gray-400 line-through" : "text-gray-900")}>{t.title}</button>
                          {t.description && (
                            <p className={"text-xs mt-0.5 " + (t.status === "Завершено" ? "text-gray-300" : "text-gray-500")}>{t.description}</p>
                          )}
                          {t.client && (linkedContext && !deleteMode ? <LinkedRecordLink className="block text-xs text-blue-700 hover:underline mt-0.5" href={taskContextHref(linkedContext)}>{taskContextLabel(linkedContext)} · {t.client}</LinkedRecordLink> : <p className="text-xs text-gray-500 mt-0.5">{linkedContext ? taskContextLabel(linkedContext) : "Контекст"} · {t.client}</p>)}
                        </td>
                        <td>
                          <div className="flex justify-start">
                            <AssigneeStack assigneeIds={t.assignee_ids} profileMap={profileMap} />
                          </div>
                        </td>
                        <td className="text-xs">
                          {t.due_date ? (
                            <span className={"flex items-center gap-1.5 font-medium " + (overdue && t.status !== "Завершено" ? "text-red-600" : "text-gray-800")}>
                              <Calendar className="size-3.5 shrink-0" />{formatDisplay(t.due_date)}
                            </span>
                          ) : <span className="text-gray-500">—</span>}
                          {(t.created_date || t.created_at) && <p className="mt-1 text-xs text-gray-500 tabular-nums">Создана {formatDisplay(t.created_date || t.created_at)}</p>}
                        </td>
                        <td>
                          <div className="flex justify-start">
                            <span className={"inline-flex items-center gap-1.5 text-xs font-medium " + (priorityColors[t.priority] || "text-gray-500")}><span className="size-1.5 shrink-0 rounded-full bg-current" />{t.priority || "—"}</span>
                          </div>
                        </td>
                        <td>
                          <div className="flex justify-start">
                            <Badge className={"h-auto min-h-6 max-w-full justify-start whitespace-normal rounded-md px-2 py-1 text-xs " + (statusColors[displayStatus] || "bg-gray-100 text-gray-600")}><span className="size-1.5 shrink-0 rounded-full bg-current" />{displayStatus || "Без статуса"}</Badge>
                          </div>
                        </td>
                        <td className="px-2 max-md:absolute max-md:right-2 max-md:top-2">
                          {deleteMode ? (
                            <button
                              onPointerDown={e => e.stopPropagation()}
                              onContextMenu={e => e.stopPropagation()}
                              onClick={e => { e.stopPropagation(); toggleSelect(t.id); }}
                              aria-label={(selectedIds.has(t.id) ? "Снять выделение: " : "Выбрать: ") + t.title}
                              className="mx-auto flex size-8 items-center justify-center rounded-md text-gray-500 hover:text-blue-600 focus-visible:ring-2 focus-visible:ring-blue-500 transition-colors"
>
                              {selectedIds.has(t.id) ? <CheckSquare className="w-4 h-4 text-red-500" /> : <Square className="w-4 h-4" />}
                            </button>
                          ) : (
                            <DropdownMenu>
                              <DropdownMenuTrigger aria-label={"Действия с задачей " + t.title} className="inline-flex size-8 items-center justify-center rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900 focus-visible:ring-2 focus-visible:ring-blue-500">
                                <MoreHorizontal className="w-4 h-4" />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent align="end" className="w-40">
                                <DropdownMenuItem onClick={() => openEditTask(t)}><Edit3 className="w-4 h-4 mr-2" />Редактировать</DropdownMenuItem>
                                <DropdownMenuItem onClick={() => setDeleteTask(t)} className="text-red-600 focus:text-red-700 focus:bg-red-50"><Trash2 className="w-4 h-4 mr-2" />Удалить</DropdownMenuItem>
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

      {showAdd && <AddTaskModalDyn onClose={() => setShowAdd(false)} onAdd={handleAdd} />}
      {editTask && <EditTaskModalDyn task={editTask} onClose={() => { setEditTask(null); clearViewParam(); }} onSave={handleEdit} />}

      <ConfirmDialog open={!!deleteTask} title="Удалить задачу?" message={deleteTask?.title || ""}
        hint="Задача и её назначения будут удалены." onCancel={() => setDeleteTask(null)}
        onConfirm={() => { if (deleteTask) void handleDelete(deleteTask.id); setDeleteTask(null); }} />
      <ConfirmDialog
        open={confirmDelete}
        title="Удаление задач"
        message={`Удалить ${selectedIds.size} ${selectedIds.size === 1 ? "задачу" : selectedIds.size < 5 ? "задачи" : "задач"}?`}
        hint={selectedRows.slice(0, 3).map(task => {
          const title = task.title?.trim() || "Задача №" + task.id;
          return title.length > 36 ? title.slice(0, 35) + "…" : title;
        }).join(", ") + (selectedRows.length > 3 ? " и ещё " + (selectedRows.length - 3) : "") + ". Действие необратимо."}
        confirmLabel="Удалить"
        cancelLabel="Отмена"
        onConfirm={handleBulkDelete}
        onCancel={() => setConfirmDelete(false)}
 />

      <ConfirmDialog
        open={!!confirmComplete}
        title="Завершить задачу?"
        message="Задача будет помечена как завершённая и скрыта из общего списка."
        confirmLabel="Завершить"
        cancelLabel="Отмена"
        onConfirm={() => confirmComplete && doToggleStatus(confirmComplete.id, confirmComplete.currentStatus)}
        onCancel={() => setConfirmComplete(null)}
 />
    </div>
  );
}

export default function TasksPage() {
  return (
    <Suspense fallback={<div className="p-6"><Loader2 className="w-6 h-6 animate-spin" /></div>}>
      <TasksContent />
    </Suspense>
  );
}
