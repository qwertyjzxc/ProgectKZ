"use client";
import { useIsPartner } from "@/components/PartnerBadge";
import PartnerEditor from "@/components/PartnerEditor";

import { useState, useEffect, useCallback } from "react";
import { useEscapeKey } from "@/lib/use-escape";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import ConfirmDialog from "@/components/ConfirmDialog";
import { formatBudgetRange } from "@/lib/budget-range";
import { formatDateOnly, todayRuAlmaty, toISODate } from "@/lib/format";
import { formatPhone, phoneToWa } from "@/components/PhoneInput";
import { acceptsMatches, DEAL_DONE_STATUS, parseTags, availableClientTags, activeClientStatus, validResumeDate } from "@/lib/client-status";
import { clientContractStatus, isApartmentRental, isCommercial, contractTypeOptions } from "@/lib/client-preferences";
import { normalizeClientSource } from "@/lib/client-source";
import { rentalStatus, RENTAL_STATUS_LABELS } from "@/lib/rental-period";
import { fileViewHref } from "@/lib/file-links";
import { type Client, completedColors, getInitials } from "@/lib/client-types";
import ClientObjectsBlock from "@/components/ClientObjectsBlock";
import MatchPanel from "@/components/MatchPanel";
import ContextTasks from "@/components/ContextTasks";
import { LinkedRecordLink } from "@/components/LinkedCardNavigation";
import { taskListLink } from "@/lib/notify-links";
import AssignTaskModal from "@/components/AssignTaskModal";
import type { ActivityEntry } from "@/lib/activity";
import { parseDueMs } from "@/lib/almaty";
import { isInactiveTask } from "@/lib/task-status";
import { type LucideIcon, CalendarDays, CheckCircle2, Edit3, X, History, Loader2, Trash2, Home, MapPin, Building, Ruler, FileText, Banknote, Briefcase, Phone, User, Users, Paperclip, ListChecks, PawPrint, ArrowRightCircle, ChevronLeft, ChevronRight, Plus } from "lucide-react";

function CardSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-3 sm:p-4 has-[>div:empty]:hidden">
      <h3 className="mb-3 text-sm font-semibold text-gray-900">{title}</h3>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3">{children}</div>
    </section>
  );
}

function DetailItem({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: React.ReactNode }) {
  // ТЗ: незаполненные поля не показываем вообще (без прочерков)
  if (value === null || value === undefined || value === "") return null;
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <div className="size-8 rounded-md bg-gray-50 flex items-center justify-center shrink-0"><Icon className="size-4 text-gray-500" /></div>
      <div className="min-w-0 flex-1">
        <p className="text-xs text-gray-500">{label}</p>
        <p className="mt-0.5 break-words text-sm font-medium leading-snug text-gray-900">{typeof value === 'number' ? value.toLocaleString("ru-RU") : value}</p>
      </div>
    </div>
  );
}

function formatDateTime(dateStr: string): string {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr || "";
  return d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

// Короткий формат для строк журнала: «14.10, 11:25»
function formatShort(dateStr: string): string {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr || "";
  return d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

// «15.10, 12:00» из datetime-local / ISO строки задачи
function formatDue(due: string): string {
  const d = new Date(due);
  if (isNaN(d.getTime())) return due || "";
  return d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

// Площадь: приоритет — числовой диапазон, легаси-текст — фолбэк
function formatArea(c: Client): string | null {
  const min = c.area_min ?? null;
  const max = c.area_max ?? null;
  const unit = c.type === "Земля" ? " " + (c.area_unit || "сот") : " м²";
  if (min != null && max != null && (min > 0 || max > 0)) return `${min} — ${max}${unit}`;
  if (max != null && max > 0) return `${max}${unit}`;
  if (min != null && min > 0) return `от ${min}${unit}`;
  return c.area ? c.area + unit : null;
}

function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className="w-4 h-4">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
    </svg>
  );
}

export default function ViewClientModal({ client, category, isAdmin, onClose, onEdit, onAssign, onComplete }: { client: Client; category: string; isAdmin: boolean; onClose: () => void; onEdit?: () => void; onAssign: () => void; onComplete?: () => void }) {
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(true);
  const [deleteTarget, setDeleteTarget] = useState<ActivityEntry | null>(null);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [objectsOpen, setObjectsOpen] = useState(false);
  const [objectsVersion, setObjectsVersion] = useState(0);
  const [matchesVersion, setMatchesVersion] = useState(0);
  const [replaceTask, setReplaceTask] = useState<number | null>(null);
  const [taskBusy, setTaskBusy] = useState(false);
  const [taskError, setTaskError] = useState("");
  useEscapeKey(onClose, !objectsOpen && replaceTask === null);
  const clientTable = "clients_" + category;
  const taskKey = clientTable + ":" + client.id;
  type ClientTask = { id: number; title: string; due_date: string; status: string; description?: string; is_resume_task?: boolean };
  const [taskResult, setTaskResult] = useState<{ key: string; tasks: ClientTask[]; hasContact?: boolean; error?: string }>();
  const [restore, setRestore] = useState<{ key: string; busy?: boolean; error?: string }>();
  const contactKey = taskKey + ":" + client.resume_date;
  const restoring = restore?.key === contactKey && restore.busy;
  async function restoreContact() {
    if (restoring) return;
    setRestore({ key: contactKey, busy: true });
    try {
      const response = await fetch("/api/clients/" + category + "/" + client.id, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "restore-contact", resume_date: client.resume_date }),
      });
      const result = await response.json();
      if (!response.ok || !result.restored) throw new Error(result.error || "Не удалось восстановить задачу");
      setTaskResult(previous => previous?.key === taskKey ? { ...previous, hasContact: true } : previous);
      setRestore(undefined);
      window.dispatchEvent(new Event("crm-task-created"));
    } catch (error) {
      setRestore({ key: contactKey, error: error instanceof Error ? error.message : "Не удалось восстановить задачу" });
    }
  }
  const [selectedTask, setSelectedTask] = useState<number | null>(null);
  const openTasks = taskResult?.key === taskKey ? taskResult.tasks : [];
  const taskIndex = Math.max(0, openTasks.findIndex(task => task.id === selectedTask));
  const nextAction = openTasks[taskIndex];
  const loadingTasks = taskResult?.key !== taskKey;
  const navigateTask = (step: number) => {
    const task = openTasks[taskIndex + step];
    if (task) setSelectedTask(task.id);
  };
  useEffect(() => {
    let controller = new AbortController();
    const refresh = () => {
      controller.abort();
      controller = new AbortController();
      const signal = controller.signal;
      const query = new URLSearchParams({ entity_table: clientTable, entity_id: String(client.id), limit: "1000" });
      fetch("/api/tasks?" + query, { signal }).then(async res => {
        const data = await res.json();
        if (!res.ok || !Array.isArray(data)) throw new Error(data.error || "Не удалось загрузить задачи");
        const tasks = (data as ClientTask[]).filter(task => !isInactiveTask(task.status)).sort((a, b) => {
          const aDue = parseDueMs(a.due_date) ?? Infinity;
          const bDue = parseDueMs(b.due_date) ?? Infinity;
          return aDue < bDue ? -1 : aDue > bDue ? 1 : a.id - b.id;
        });
        const hasContact = (data as ClientTask[]).some(task =>
          (task.is_resume_task || (task.title?.startsWith("Связаться повторно:") &&
            task.description?.startsWith("Автозадача: клиент приостановлен"))) &&
          (!isInactiveTask(task.status) || task.due_date?.slice(0, 10) === client.resume_date));
        if (!signal.aborted) setTaskResult({ key: taskKey, tasks, hasContact });
      }).catch(error => { if (!signal.aborted) setTaskResult(previous => ({ key: taskKey, tasks: previous?.key === taskKey ? previous.tasks : [], error: error.message })); });
    };
    refresh();
    window.addEventListener("crm-task-created", refresh);
    window.addEventListener("crm-client-object-changed", refresh);
    return () => { controller.abort(); window.removeEventListener("crm-task-created", refresh); window.removeEventListener("crm-client-object-changed", refresh); };
  }, [taskKey, clientTable, client.id, client.resume_date]);
  const isArenda = category !== "prodaja";
  const apartmentRental = isApartmentRental(category, client.type);
  const shownContractStatus = clientContractStatus(client.contract_status, client.contract_valid_until) || "Истёк";
  const shownTags = parseTags(client.tags).filter(tag => tag !== "Партнёры" && availableClientTags(client.type).includes(tag));
  const closed = client.completed === DEAL_DONE_STATUS;
  const [partnerFor, setPartnerFor] = useState("");
  const alreadyPartner = useIsPartner(client.phone_masked ? undefined : client.phone, clientTable + ":" + client.id);
  const canMatch = !client.archived_at && acceptsMatches(client.completed);
  const [dealResult, setDealResult] = useState<{
    key: string; deals?: Array<{ href: string; address?: string } & Parameters<typeof rentalStatus>[0]>; error?: boolean;
  }>();
  const dealKey = category + "/" + client.id;
  const linkedDeals = closed && dealResult?.key === dealKey ? dealResult.deals ?? [] : [];
  const [rentalDay, setRentalDay] = useState(() => toISODate(todayRuAlmaty()));
  const linkedDeal = isArenda ? linkedDeals.find(deal => rentalStatus(deal, rentalDay) === "active") ??
    linkedDeals.find(deal => rentalStatus(deal, rentalDay) === "scheduled") ?? linkedDeals[0] : linkedDeals[0];
  const rent = isArenda && linkedDeal ? rentalStatus(linkedDeal, rentalDay) : null;
  useEffect(() => {
    if (!closed) return;
    const controller = new AbortController();
    const refresh = () => {
      setRentalDay(toISODate(todayRuAlmaty()));
      fetch("/api/clients/" + dealKey + "?section=linked-deal", { signal: controller.signal })
        .then(async res => {
          if (!res.ok) throw new Error("Не удалось загрузить связанную сделку");
          const { deal, deals } = await res.json();
          if (!controller.signal.aborted) setDealResult({ key: dealKey, deals: Array.isArray(deals) ? deals : deal ? [deal] : [] });
        })
        .catch(() => { if (!controller.signal.aborted) setDealResult({ key: dealKey, error: true }); });
    };
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [closed, dealKey]);
  const phoneVisible = !client.phone_masked && !!client.phone;

  const loadActivity = useCallback(() => {
    fetch("/api/activity?client_table=" + clientTable + "&client_id=" + client.id)
      .then(res => res.json())
      .then(data => { if (Array.isArray(data)) setActivity(data); })
      .catch(() => {})
      .finally(() => setActivityLoading(false));
  }, [clientTable, client.id]);

  useEffect(() => { loadActivity(); }, [loadActivity]);

  const handleDeleteActivity = async () => {
    if (!deleteTarget) return;
    try {
      const res = await fetch("/api/activity/" + deleteTarget.id, { method: "DELETE" });
      if (!res.ok) throw new Error("Ошибка удаления");
      setActivity(prev => prev.filter(a => a.id !== deleteTarget.id));
      setDeleteTarget(null);
    } catch {
      // ignore
    }
  };

  const toggleExpanded = (id: number) => {
    setExpanded(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const refreshObjectActivity = useCallback(() => {
    loadActivity();
    window.dispatchEvent(new Event("crm-client-object-changed"));
  }, [loadActivity]);

  useEffect(() => {
    window.addEventListener("crm-task-created", loadActivity);
    return () => window.removeEventListener("crm-task-created", loadActivity);
  }, [loadActivity]);

  const completeTask = async (id: number, notify = true) => {
    setTaskBusy(true);
    setTaskError("");
    try {
      const response = await fetch("/api/tasks/" + id, {
        method: "PUT", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ status: "Завершено" }),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error || "Не удалось завершить задачу");
      }
      const remaining = openTasks.filter(task => task.id !== id);
      const completedIndex = openTasks.findIndex(task => task.id === id);
      setSelectedTask(remaining[Math.min(Math.max(0, completedIndex), remaining.length - 1)]?.id ?? null);
      setTaskResult({ key: taskKey, tasks: remaining });
      if (notify) window.dispatchEvent(new Event("crm-task-created"));
    } catch (error) {
      setTaskError(error instanceof Error ? error.message : "Не удалось завершить задачу");
    } finally {
      setTaskBusy(false);
    }
  };

  const journalLine = (a: ActivityEntry): { head: string; details: boolean } => {
    const actor = a.actor_name || "Сотрудник";
    if (a.action === "create") return { head: `${actor} добавил клиента`, details: false };
    if (a.action === "task" || a.action === "event") return { head: a.message, details: false };
    const statusChange = (a.changes || []).find(ch => ch.field === "completed");
    if (statusChange && (a.changes || []).length === 1) {
      return { head: `Статус изменён: ${statusChange.oldValue || "—"} → ${statusChange.newValue || "—"}`, details: false };
    }
    if (statusChange) {
      return { head: `Статус изменён: ${statusChange.oldValue || "—"} → ${statusChange.newValue || "—"}`, details: true };
    }
    const labels = (a.changes || []).map(ch => ch.label).join(", ");
    return { head: `${actor} изменил${labels ? ": " + labels : " данные"}`, details: (a.changes || []).length > 0 };
  };

  const contractFileObj = (() => {
    try {
      const p = JSON.parse(client.contract_file || "null");
      return p && typeof p === "object" && p.name && p.url ? p as { name: string; url: string } : null;
    } catch {
      return null;
    }
  })();

  const hasContract = !!(client.contract || client.contract_status || client.contract_type || client.contract_date || client.contract_valid_until || contractFileObj);
  const journalSidebar = activity.length > 3;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/50" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={"bg-card sm:rounded-2xl shadow-xl w-full h-dvh sm:h-auto sm:max-h-[92dvh] flex flex-col border " + (journalSidebar ? "max-w-7xl" : "max-w-5xl")} onClick={e => e.stopPropagation()}>
        {/* Шапка: ФИО + статус + дата обращения с подписью (ТЗ §9) */}
        <div className="relative px-4 sm:px-6 py-4 border-b shrink-0 bg-card sm:rounded-t-2xl z-10">
          <div className="flex flex-wrap items-start justify-between gap-3 pr-9">
            <div className="min-w-0">
              <h2 className="text-xl font-semibold tracking-tight text-gray-900 break-words">{client.name || "Без имени"}</h2>
              <div className="flex items-center gap-3 mt-2 flex-wrap">
                {client.archived_at && <Badge className="bg-gray-100 text-gray-700">В архиве</Badge>}
                {alreadyPartner && <Badge className="bg-blue-50 text-blue-700">Партнёр</Badge>}
                <Badge className={"text-sm px-3 py-1 " + (rent === "active" || rent === "scheduled"
                  ? "bg-blue-100 text-blue-800" : completedColors[activeClientStatus(client.completed)] || "bg-gray-100 text-gray-700")}>
                  {rent ? RENTAL_STATUS_LABELS[rent] : closed && isArenda && dealResult?.key !== dealKey ? "Проверяем статус аренды…" : activeClientStatus(client.completed) || "Выберите статус"}
                </Badge>
                {linkedDeals.length === 1 && (rent === "active" || rent === "scheduled") && linkedDeal?.rental_end_date && (
                  <span className="text-sm text-muted-foreground">До {formatDateOnly(linkedDeal.rental_end_date)} включительно</span>
                )}
                {closed && dealResult?.key === dealKey && dealResult.error && (
                  <span className="text-xs text-muted-foreground">Не удалось загрузить статус договора</span>
                )}
                {client.date && (
                  <span className="text-sm text-gray-500 flex items-center gap-1.5">
                    <CalendarDays className="w-4 h-4" />
                    <span className="text-xs text-gray-400">Дата обращения:</span> {client.date}
                  </span>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {linkedDeals.length === 1 && <LinkedRecordLink className={buttonVariants({ variant: "blue", size: "sm" })} href={linkedDeals[0].href}>Открыть сделку</LinkedRecordLink>}
              {isAdmin && !closed && !client.archived_at && onComplete && (
                <Button variant="blue" size="sm" onClick={onComplete}>
                  <CheckCircle2 className="w-4 h-4 mr-1" />Завершить сделку
                </Button>
              )}
              {isCommercial(client.type) && !client.archived_at && !alreadyPartner && (
                <Button variant="outline" size="sm" disabled={!closed} title={closed ? undefined : "Доступно после завершения сделки"} onClick={() => setPartnerFor(taskKey)}>Сделать партнёром</Button>
              )}
              {onEdit && <Button variant="outline" size="sm" onClick={onEdit}><Edit3 className="w-4 h-4 mr-1" />Редактировать</Button>}
              <Button variant="ghost" size="icon" aria-label="Закрыть карточку клиента" className="absolute right-2 top-2 sm:right-4 sm:top-4" onClick={onClose}><X className="w-4 h-4" /></Button>
            </div>
          </div>
        </div>
        <div className={"flex-1 min-h-0 flex flex-col overflow-y-auto " + (journalSidebar ? "lg:flex-row lg:overflow-hidden" : "")}>
          {/* Короткий журнал занимает только высоту записей под карточкой. */}
          <div className={"order-2 w-full shrink-0 border-t bg-gray-50/80 flex flex-col " + (journalSidebar ? "lg:order-none lg:w-[280px] lg:border-t-0 lg:border-r" : "")}>
            <div className="flex flex-wrap items-center gap-2 px-4 py-3 shrink-0">
              <h3 className="text-sm font-semibold text-gray-800 flex items-center gap-1.5"><History className="w-3.5 h-3.5" />Журнал действий</h3>
              {activityLoading ? <Loader2 aria-label="Загрузка журнала" className="size-4 animate-spin text-muted-foreground" /> :
                activity.length === 0 && <span className="text-xs text-muted-foreground">Действий пока нет</span>}
            </div>
            {!activityLoading && activity.length > 0 && (
              <div className={"px-4 pb-3 space-y-3 " + (journalSidebar ? "lg:flex-1 lg:min-h-0 lg:overflow-y-auto" : "")}>
                {activity.map(a => {
                  const line = journalLine(a);
                  return (
                    <div key={a.id} className="flex items-start gap-2.5 group">
                      <div className="w-6 h-6 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center text-[10px] font-bold shrink-0">{getInitials(a.actor_name)}</div>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-gray-800 leading-relaxed">
                          {line.head}
                          {isAdmin && (
                            <button
                              onClick={() => setDeleteTarget(a)}
                              title="Удалить"
                              className="ml-1 p-0.5 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors align-middle opacity-100"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          )}
                        </p>
                        {line.details && a.changes && a.changes.length > 0 && (
                          <>
                            <button type="button" onClick={() => toggleExpanded(a.id)} className="text-[11px] text-blue-600 hover:underline mt-0.5">
                              {expanded.has(a.id) ? "Скрыть подробнее" : "Подробнее"}
                            </button>
                            {expanded.has(a.id) && (
                              <div className="mt-1 space-y-0.5 rounded bg-white border border-gray-100 px-2 py-1.5">
                                {a.changes.map(ch => (
                                  <p key={ch.field} className="text-[11px] text-gray-500 flex flex-wrap items-baseline gap-x-1">
                                    <span className="text-gray-400">{ch.label}:</span>
                                    <span className="text-gray-400 line-through">{ch.oldValue}</span>
                                    <span>→</span>
                                    <span className="font-medium text-gray-700">{ch.newValue}</span>
                                  </p>
                                ))}
                              </div>
                            )}
                          </>
                        )}
                        <p className="text-[11px] text-gray-400 mt-0.5">
                          {a.action === "create" ? formatDateTime(a.created_at) : `${a.actor_name || "Сотрудник"} · ${formatShort(a.created_at)}`}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          {/* Справа: Запрос клиента → Условия → Контакт → Следующее действие (ТЗ) */}
          <div className={"order-1 min-w-0 shrink-0 bg-gray-50/50 p-3 sm:p-4 space-y-3 " + (journalSidebar ? "lg:flex-1 lg:overflow-y-auto" : "")}>
            {canMatch && <MatchPanel key={taskKey + ":" + matchesVersion} source={clientTable} id={String(client.id)}
              phone={phoneVisible ? client.phone : null} onAdded={() => {
                setObjectsVersion(value => value + 1);
                refreshObjectActivity();
              }} />}
            <CardSection title="Запрос клиента">
              <DetailItem icon={Home} label="Тип недвижимости" value={client.type === "Земля" ? client.type : client.type === "Дома" ? "Дом" : client.type === "Помещения" ? "Помещение" : client.type} />
              <DetailItem icon={MapPin} label="Район" value={client.district} />
              <DetailItem icon={Building} label="Жилой комплекс" value={client.jk} />
              {!["Помещение","Помещения","Земля"].includes(client.type) && <DetailItem icon={Home} label="Кол-во комнат" value={client.rooms} />}
              <DetailItem icon={Ruler} label="Площадь" value={formatArea(client)} />
              <DetailItem icon={MapPin} label="Предпочтительный адрес / улица" value={client.address} />
              {client.type === "Земля" && <DetailItem icon={Home} label="Участок под" value={client.plot_type} />}
              {client.type === "Земля" && <DetailItem icon={Home} label="Назначение" value={client.purpose} />}
              {client.type === "Земля" && <DetailItem icon={Home} label="Коммуникации" value={client.communications} />}
              {client.type === "Земля" && <DetailItem icon={Home} label="Подъездные пути" value={client.access} />}
              {client.premise_type && <DetailItem icon={Building} label="Тип помещения" value={client.premise_type} />}
              {client.finishing && !(isArenda && ["Дом", "Дома"].includes(client.type)) && <DetailItem icon={Home} label="Отделка" value={client.finishing} />}
            </CardSection>

            <CardSection title={isArenda ? "Условия аренды" : "Условия покупки"}>
              <DetailItem icon={Banknote} label={isArenda ? "Бюджет, ₸/мес" : "Бюджет, ₸"} value={formatBudgetRange(client.amount_min ?? null, client.amount ?? null) || null} />
              <DetailItem icon={Briefcase} label="Меблировка" value={client.furniture} />
              {isArenda && <DetailItem icon={CalendarDays} label="Срок аренды" value={client.rental_period} />}
              <DetailItem icon={CalendarDays} label="Дата обращения" value={client.date} />
              <DetailItem icon={Banknote} label="Способ оплаты" value={client.payment_method} />
              {apartmentRental && <DetailItem icon={CalendarDays} label="Дата заезда" value={client.move_in_date ? formatDateOnly(client.move_in_date) : null} />}
            </CardSection>

            <CardSection title="Контакт">
              {phoneVisible ? (
                <div className="flex items-start gap-3 sm:col-span-2">
                  <div className="w-9 h-9 rounded-lg bg-blue-50 flex items-center justify-center shrink-0"><Phone className="w-4 h-4 text-blue-600" /></div>
                  <div>
                    <p className="text-xs text-gray-500">Телефон</p>
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium text-gray-900">{formatPhone(client.phone)}</p>
                      <a
                        href={`https://wa.me/${phoneToWa(client.phone)}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        title="Открыть переписку в WhatsApp"
                        className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-green-50 text-green-600 hover:bg-green-100 transition-colors"
                      >
                        <WhatsAppIcon />
                      </a>
                    </div>
                  </div>
                </div>
              ) : (
                <DetailItem icon={Phone} label="Телефон" value={client.phone_masked ? "Скрыт" : null} />
              )}
              {apartmentRental && <>
                <DetailItem icon={User} label="Кто будет проживать" value={client.who_lives} />
                <DetailItem icon={Users} label="Количество человек" value={client.people_count} />
                <DetailItem icon={PawPrint} label="Животные" value={[client.pets, client.pets === "Есть" ? client.pet_details : ""].filter(Boolean).join(" · ")} />
              </>}
              <DetailItem icon={User} label="Ответственный брокер" value={client.broker} />
              <DetailItem icon={ArrowRightCircle} label="Источник обращения" value={normalizeClientSource(client.source)} />
              {isCommercial(client.type) && client.city && <DetailItem icon={MapPin} label="Город" value={client.city} />}
            </CardSection>
            <DetailItem icon={FileText} label="Комментарий к договору" value={client.contract_comment} />

            <section className="w-full rounded-xl border bg-card p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-blue-700"><ArrowRightCircle className="size-4" />Следующее действие</h3>
                <Button size="sm" variant="outline" className="text-blue-700" onClick={onAssign} disabled={taskBusy}><Plus className="size-3.5" />Добавить</Button>
              </div>
              {nextAction ? (
                <>
                  <div className="relative mt-2 flex cursor-pointer items-center gap-1.5 rounded-lg bg-gray-50 px-1.5 py-1.5 transition-colors hover:bg-blue-50">
                    <span className="relative z-10 cursor-default"><Button size="icon-sm" variant="ghost" aria-label="Предыдущая задача" disabled={taskIndex === 0 || taskBusy} onClick={() => navigateTask(-1)}><ChevronLeft className="size-4" /></Button></span>
                    <div className="min-w-0 flex-1" aria-live="polite">
                      <LinkedRecordLink href={taskListLink(nextAction.id)} className="block break-words text-sm font-semibold text-blue-700 hover:underline after:absolute after:inset-0 after:z-[1] after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-blue-500" aria-label={"Открыть задачу: " + nextAction.title}>{nextAction.title}</LinkedRecordLink>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-gray-500"><span className="tabular-nums">{taskIndex + 1} / {openTasks.length}</span>{nextAction.due_date && <span className="inline-flex items-center gap-1"><CalendarDays className="size-3.5" />{formatDue(nextAction.due_date)}</span>}</p>
                    </div>
                    <span className="relative z-10 cursor-default"><Button size="icon-sm" variant="ghost" aria-label="Следующая задача" disabled={taskIndex >= openTasks.length - 1 || taskBusy} onClick={() => navigateTask(1)}><ChevronRight className="size-4" /></Button></span>
                  </div>
                  <div className="flex flex-wrap gap-1.5 pt-2">
                    <Button size="sm" variant="outline" disabled={taskBusy} onClick={() => void completeTask(nextAction.id)}><CheckCircle2 className="size-3.5" />Завершить задачу</Button>
                    <Button size="sm" variant="ghost" disabled={taskBusy} onClick={() => setReplaceTask(nextAction.id)}>Завершить и назначить</Button>
                  </div>
                </>
              ) : <p className="mt-3 text-sm text-gray-500">{loadingTasks ? "Загрузка задач…" : "Нет открытых задач"}</p>}
              {taskResult?.key === taskKey && taskResult.error && <p role="alert" className="mt-2 text-xs text-red-600">{taskResult.error}</p>}
              {taskError && <p role="alert" className="mt-2 text-xs text-red-600">{taskError}</p>}
              {replaceTask !== null && <AssignTaskModal clientName={client.name} clientId={client.id} clientTable={clientTable}
                onClose={() => setReplaceTask(null)} onCreated={async () => {
                  await completeTask(replaceTask, false);
                  setReplaceTask(null);
                }} />}
            </section>

            {/* Договор с клиентом (ТЗ §11) */}
            {hasContract && (
              <div className="border border-gray-200 rounded-xl p-4">
                <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3 flex items-center gap-1.5"><ListChecks className="w-3.5 h-3.5" />Договор с клиентом</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {shownContractStatus && (
                    <div>
                      <Badge className={shownContractStatus === "Подписан" ? "bg-green-100 text-green-800" : shownContractStatus === "Расторгнут" ? "bg-red-100 text-red-800" : "bg-gray-100 text-gray-700"}>
                        {shownContractStatus}
                      </Badge>
                    </div>
                  )}
                  <DetailItem icon={FileText} label="Вид договора" value={client.contract_type && contractTypeOptions(category, client.type).includes(client.contract_type) ? client.contract_type : client.contract_kind} />
                  <DetailItem icon={FileText} label="Номер договора" value={client.contract} />
                  <DetailItem icon={CalendarDays} label="Дата подписания" value={client.contract_date ? formatDateOnly(client.contract_date) : null} />
                  <DetailItem icon={CalendarDays} label="Срок действия" value={client.contract_valid_until ? formatDateOnly(client.contract_valid_until) : null} />
                </div>
                {contractFileObj && (
                  <a href={fileViewHref(contractFileObj.url)} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1.5 text-sm text-blue-600 hover:underline">
                    <Paperclip className="w-3.5 h-3.5" />{contractFileObj.name}
                  </a>
                )}
              </div>
            )}

            {(client.reason || client.status_comment || client.resume_date) && (
              <div className="bg-amber-50 border border-amber-200 rounded-xl p-4">
                <p className="text-xs text-amber-700 mb-1 font-medium">Причина закрытия / приостановки</p>
                {client.reason && <p className="text-sm text-gray-800">{client.reason}</p>}
                {client.status_comment && <p className="text-sm text-gray-600 mt-0.5">{client.status_comment}</p>}
                {client.resume_date && <p className="text-xs text-gray-500 mt-1">Повторный контакт: {client.resume_date}</p>}
                {!client.archived_at && client.completed === "Приостановлен" && validResumeDate(client.resume_date) &&
                  !loadingTasks && taskResult?.hasContact === false && (
                  <div className="mt-2">
                    <Button type="button" size="sm" variant="outline" disabled={restoring} onClick={restoreContact}>
                      {restoring ? "Восстанавливаем…" : "Восстановить задачу повторного контакта"}
                    </Button>
                    {restore?.key === contactKey && restore.error && <p role="alert" className="mt-1 text-xs text-red-600">{restore.error}</p>}
                  </div>
                )}
              </div>
            )}
            {shownTags.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {shownTags.map(tag => (
                  <span key={tag} className="px-2.5 py-1 rounded-full bg-blue-50 border border-blue-200 text-xs text-blue-700">{tag}</span>
                ))}
              </div>
            )}
            {client.preferences && (
              <div className="bg-blue-50/60 border border-blue-100 rounded-xl p-4">
                <p className="text-xs text-gray-500 mb-1">Предпочтения</p>
                <p className="text-sm text-gray-800 whitespace-pre-wrap">{client.preferences}</p>
              </div>
            )}
            {client.notes && (
              <div className="bg-gray-50 rounded-xl p-4">
                <p className="text-xs text-gray-500 mb-1 flex items-center gap-1"><FileText className="w-3.5 h-3.5" />Заметки</p>
                <p className="text-sm text-gray-800 whitespace-pre-wrap">{client.notes}</p>
              </div>
            )}
            {(client.documents || "").trim() && ((() => {
              try {
                const docs = JSON.parse(client.documents || "[]");
                if (!Array.isArray(docs) || !docs.length) return null;
                return (
                  <div className="bg-gray-50 rounded-xl p-4">
                    <p className="text-xs text-gray-500 mb-2 flex items-center gap-1"><Paperclip className="w-3.5 h-3.5" />Документы</p>
                    <ul className="space-y-1.5">
                      {docs.map((d: { name: string; url: string }, i: number) => (
                        <li key={i}>
                          <a href={fileViewHref(d.url)} target="_blank" rel="noopener noreferrer" className="text-sm text-blue-600 hover:underline flex items-center gap-1.5 truncate"><FileText className="w-3.5 h-3.5 shrink-0" />{d.name}</a>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              } catch {
                return null;
              }
            })())}

            {/* Предложенные объекты: связь с разделом Krisha (ТЗ п.16) — внизу справа */}
            <ClientObjectsBlock canAdd={canMatch} key={objectsVersion} clientTable={clientTable} clientId={client.id} open={objectsOpen}
              clientPhone={phoneVisible ? client.phone : null}
              onOpenChange={setObjectsOpen} onChanged={() => {
                setMatchesVersion(value => value + 1);
                refreshObjectActivity();
              }} />
            {linkedDeals.length > 1 && <section className="space-y-2 rounded-xl border p-4">
              <h3 className="text-sm font-semibold">Оформленные сделки ({linkedDeals.length})</h3>
              {linkedDeals.map((deal, i) => <LinkedRecordLink key={deal.href} href={deal.href} className="block rounded-lg bg-blue-50 p-2 text-sm text-blue-700 hover:underline">
                {deal.address || "Сделка " + (i + 1)}
                {isArenda && <span className="block text-xs text-gray-600">{RENTAL_STATUS_LABELS[rentalStatus(deal, rentalDay)]}{deal.rental_end_date && " · до " + formatDateOnly(deal.rental_end_date)}</span>}
              </LinkedRecordLink>)}
            </section>}
            <ContextTasks context={{ table: isArenda ? "clients_arenda" : "clients_prodaja", id: String(client.id) }}
              name={client.name} canAssign={false} />
          </div>
        </div>
      </div>

      {partnerFor === taskKey && closed && isCommercial(client.type) && !client.archived_at && (
        <PartnerEditor origin={{ client, table: clientTable }} onClose={() => setPartnerFor("")} onSaved={() => setPartnerFor("")} />
      )}
      <ConfirmDialog
        open={!!deleteTarget}
        title="Удаление записи"
        message={deleteTarget ? "Удалить действие из журнала для этого клиента?" : ""}
        hint="Запись будет удалена без возможности восстановления."
        confirmLabel="Удалить"
        cancelLabel="Отмена"
        onConfirm={handleDeleteActivity}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
