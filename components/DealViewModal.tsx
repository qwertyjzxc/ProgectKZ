"use client";
import PartnerBadge from "@/components/PartnerBadge";

import { useState, useEffect, useCallback } from "react";
import { useEscapeKey } from "@/lib/use-escape";
import { Button } from "@/components/ui/button";
import ConfirmDialog from "@/components/ConfirmDialog";
import { formatMoney, formatDateOnly } from "@/lib/format";
import { formatPhone } from "@/components/PhoneInput";
import { type Deal, DEAL_TABLE_MAP, isClosedDeal } from "@/lib/deal-types";
import type { ActivityEntry } from "@/lib/activity";
import { fileViewHref } from "@/lib/file-links";
import { clientListLink, ownerListLink, propertyListLink } from "@/lib/notify-links";
import ContextTasks from "@/components/ContextTasks";
import { LinkedRecordLink } from "@/components/LinkedCardNavigation";
import DealRentalPeriod from "@/components/DealRentalPeriod";
import { parseTaskContext } from "@/lib/task-context";
import { parseSplit } from "@/lib/deal-split";
import { CalendarDays, ListTodo, Edit3, X, History, Loader2, Trash2, Home, MapPin, Building2, Ruler, Briefcase, FileText, Banknote, Phone, User, Users } from "lucide-react";

function getInitials(name: string): string {
  return name.split(" ").filter(Boolean).map(w => w[0]).join("").slice(0, 2).toUpperCase();
}

function CardSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border bg-card p-4">
      <h3 className="mb-3 text-sm font-semibold text-gray-900">{title}</h3>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,15rem),1fr))] gap-x-4 gap-y-3">{children}</div>
    </section>
  );
}

function DetailItem({ icon: Icon, label, value }: { icon: React.ComponentType<{ className?: string }>; label: string; value: React.ReactNode }) {
  return (
    <div className="flex min-w-0 items-start gap-2.5">
      <div className="size-8 rounded-md bg-gray-50 flex items-center justify-center shrink-0"><Icon className="size-4 text-gray-500" /></div>
      <div className="min-w-0 flex-1">
        <p className="text-xs text-gray-500">{label}</p>
        <p className="mt-0.5 break-words text-sm font-medium leading-snug text-gray-900">{(value || value === 0) ? (typeof value === 'number' ? value.toLocaleString("ru-RU") : value) : "—"}</p>
      </div>
    </div>
  );
}

function formatDateTime(dateStr: string): string {
  const d = new Date(dateStr);
  if (isNaN(d.getTime())) return dateStr || "";
  return d.toLocaleString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

const TYPE_LABELS: Record<string, string> = {
  kvartiry: "Квартиры",
  pomescheniya: "Помещения",
  zemlya: "Земля",
};

function getDealTypeLabel(id: string, category?: string): string {
  return id === "zemlya" && category === "arenda" ? "Дома" : TYPE_LABELS[id] || id;
}

function getDealTypeCardLabel(storedType: string | undefined, dealType: string | undefined, category?: string): string {
  if (storedType === "Дома") return "Дом";
  if (storedType === "Дом") return "Дом";
  if (dealType === "zemlya" && category === "arenda") return "Дом";
  if (storedType === "Земля") return "Земля";
  if (storedType === "Участок") return "Участок";
  if (dealType === "pomescheniya") return storedType === "Помещения" ? "Помещение" : storedType || "Помещение";
  return storedType || getDealTypeLabel(dealType || "", category);
}

export default function DealViewModal({ deal: viewDeal, dealType, category, rentalDay, onClose, onEdit, onAssign, onComplete, onRentalSaved }: {
  deal: Deal;
  dealType?: string;
  category?: string;
  rentalDay: string;
  onClose: () => void;
  onEdit?: (d: Deal) => void;
  onAssign: () => void;
  onComplete?: (d: Deal) => void;
  onRentalSaved?: (dates: Pick<Deal, "rental_start_date" | "rental_end_date" | "rental_released_at">) => void;
}) {
  useEscapeKey(onClose);
  const [activity, setActivity] = useState<ActivityEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(true);
  const sideHistory = activity.length >= 4;
  const [activityDeleteTarget, setActivityDeleteTarget] = useState<ActivityEntry | null>(null);
  const isPomescheniya = dealType === "pomescheniya";
  const isZemlya = dealType === "zemlya";
  const taskContext = parseTaskContext(DEAL_TABLE_MAP[dealType || "kvartiry"] || "deals_kvartiry", viewDeal.id);

  const loadActivity = useCallback(() => {
    const table = DEAL_TABLE_MAP[dealType || "kvartiry"] || "deals_kvartiry";
    fetch("/api/activity?client_table=" + encodeURIComponent(table) + "&client_id=" + viewDeal.id)
      .then(res => res.json())
      .then(data => { if (Array.isArray(data)) setActivity(data); })
      .catch(() => {})
      .finally(() => setActivityLoading(false));
  }, [dealType, viewDeal.id]);

  useEffect(() => { loadActivity(); }, [loadActivity]);

  const handleDeleteActivity = async () => {
    if (!activityDeleteTarget) return;
    try {
      const res = await fetch("/api/activity/" + activityDeleteTarget.id, { method: "DELETE" });
      if (!res.ok) throw new Error("Ошибка удаления");
      setActivity(prev => prev.filter(a => a.id !== activityDeleteTarget.id));
      setActivityDeleteTarget(null);
    } catch {
      // ignore
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-0 sm:p-4 bg-black/50" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="bg-card sm:rounded-2xl shadow-xl w-full max-w-7xl h-dvh sm:h-auto sm:max-h-[92dvh] flex flex-col border" onClick={e => e.stopPropagation()}>
        <div className="relative px-4 sm:px-6 py-4 border-b shrink-0 bg-card sm:rounded-t-2xl z-10">
          <div className="flex flex-wrap items-start justify-between gap-3 pr-9">
            <div className="min-w-0">
              <h2 className="text-xl font-semibold tracking-tight text-gray-900 break-words">{viewDeal.name || "Без имени"}</h2>
              <PartnerBadge phone={viewDeal.phone} />
              <div className="flex items-center gap-3 mt-2">
                <span className="text-sm text-gray-500 flex items-center gap-1"><CalendarDays className="w-4 h-4" />{viewDeal.date ? formatDateOnly(viewDeal.date) : "—"}</span>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="outline" size="sm" onClick={onAssign}>
                <ListTodo className="w-4 h-4 mr-1" />Назначить задачу
              </Button>
              {onEdit && <Button variant="outline" size="sm" onClick={() => onEdit({ ...viewDeal })}><Edit3 className="w-4 h-4 mr-1" />Редактировать</Button>}
              {onEdit && onComplete && !isClosedDeal(viewDeal.completed) &&
                <Button variant="blue" size="sm" onClick={() => onComplete(viewDeal)}>
                  Завершить сделку
                </Button>}
              <Button variant="ghost" size="icon" aria-label="Закрыть карточку сделки" className="absolute right-2 top-2 sm:right-4 sm:top-4" onClick={() => onClose()}><X className="w-4 h-4" /></Button>
            </div>
          </div>
        </div>
        <div className={"flex-1 min-h-0 flex flex-col overflow-y-auto " + (sideHistory ? "lg:flex-row lg:overflow-hidden" : "")}>
          <div className={"order-2 w-full shrink-0 border-t bg-gray-50/80 flex flex-col " + (sideHistory ? "lg:order-none lg:w-[280px] lg:border-t-0 lg:border-r" : "")}>
            <div className="px-4 py-3 shrink-0 flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-semibold text-gray-800 flex items-center gap-1.5"><History className="w-3.5 h-3.5" />Журнал действий</h3>
              {activityLoading ? <Loader2 aria-label="Загрузка журнала" className="size-4 animate-spin" />
                : activity.length === 0 && <span className="text-xs text-muted-foreground">Действий пока нет</span>}
            </div>
            {activity.length > 0 && <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto px-4 pb-3 space-y-3 wrap-anywhere">
              {activity.map(a => (
                  <div key={a.id} className="flex items-start gap-2.5 group">
                    <div className="w-6 h-6 rounded-full bg-blue-100 text-blue-600 flex items-center justify-center text-[10px] font-bold shrink-0">{getInitials(a.actor_name)}</div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs text-gray-800 leading-relaxed">
                        <span className="font-medium">{a.actor_name || "Сотрудник"}</span>{" "}{a.message}
                        <button
                          onClick={() => setActivityDeleteTarget(a)}
                          title="Удалить"
                          className="ml-1 p-0.5 rounded text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors align-middle opacity-100"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </p>
                      {a.changes && a.changes.length > 0 && (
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
                      <p className="text-[11px] text-gray-400 mt-0.5">{formatDateTime(a.created_at)}</p>
                    </div>
                  </div>
                ))}
            </div>}
          </div>
          <div className={"order-1 min-w-0 bg-gray-50/50 p-3 sm:p-4 space-y-3 " + (sideHistory ? "lg:order-none lg:flex-1 lg:overflow-y-auto" : "")}>
            {taskContext && <ContextTasks context={taskContext} name={viewDeal.name} canAssign={false} />}
            <CardSection title="Объект">
              {viewDeal.object_source && viewDeal.object_ref && (
                <LinkedRecordLink className="text-sm text-blue-600 hover:underline" href={viewDeal.object_source === "INTERNAL"
                  ? propertyListLink(viewDeal.object_ref)
                  : "/dashboard/krisha?object=" + encodeURIComponent(viewDeal.object_ref)}>Открыть объект</LinkedRecordLink>
              )}
              <DetailItem icon={Home} label="Тип недвижимости" value={getDealTypeCardLabel(viewDeal.type, dealType, category)} />
              <DetailItem icon={MapPin} label="Район" value={viewDeal.district} />
              <DetailItem icon={MapPin} label="Адрес" value={viewDeal.address} />
              {!isZemlya && <DetailItem icon={Building2} label="Жилой комплекс" value={viewDeal.jk} />}
              {!isPomescheniya && (!isZemlya || viewDeal.category === "arenda") && <DetailItem icon={Home} label="Кол-во комнат" value={viewDeal.rooms} />}
              <DetailItem icon={Ruler} label="Площадь" value={viewDeal.area ? viewDeal.area + " " + (viewDeal.area_unit || "м²") : null} />
              {isZemlya && <DetailItem icon={Home} label="Тип участка" value={viewDeal.plot_type} />}
              {isZemlya && <DetailItem icon={Home} label="Назначение" value={viewDeal.purpose} />}
              {isZemlya && <DetailItem icon={Home} label="Форма участка" value={viewDeal.plot_shape} />}
              {isZemlya && <DetailItem icon={Home} label="Рельеф" value={viewDeal.relief} />}
              {isZemlya && <DetailItem icon={Home} label="Подъездные пути" value={viewDeal.access} />}
              {isZemlya && <DetailItem icon={Home} label="Коммуникации" value={viewDeal.communications} />}
              {isZemlya && <DetailItem icon={Home} label="Ограничения" value={viewDeal.restrictions} />}
              {isPomescheniya && <DetailItem icon={Home} label="Отделка" value={viewDeal.finishing} />}
              {isPomescheniya && <DetailItem icon={Home} label="Планировка" value={viewDeal.layout} />}
              {isPomescheniya && <DetailItem icon={Home} label="Тип арендатора" value={viewDeal.renter_type} />}
              {isPomescheniya && <DetailItem icon={Home} label="Способ оплаты" value={viewDeal.payment} />}
              {!isPomescheniya && !isZemlya && <DetailItem icon={Briefcase} label="Меблировка" value={viewDeal.furniture} />}
            </CardSection>
            {viewDeal.category === "arenda" && isClosedDeal(viewDeal.completed) && (
              <DealRentalPeriod key={viewDeal.id} deal={viewDeal} dealType={dealType || "kvartiry"}
                today={rentalDay} editable={!!onEdit && !!viewDeal.object_ref} onSaved={onRentalSaved} />
            )}
            <CardSection title="Договор и бюджет">
              <DetailItem icon={FileText} label="Номер договора" value={viewDeal.contract} />
              {viewDeal.contract_kind && <DetailItem icon={FileText} label="Вид договора" value={viewDeal.contract_kind} />}
              <DetailItem icon={Banknote} label="Сумма сделки" value={viewDeal.amount ? formatMoney(viewDeal.amount) : null} />
              <DetailItem icon={Banknote} label="Комиссия агентства" value={viewDeal.commission ? formatMoney(viewDeal.commission) : null} />
              <DetailItem icon={Banknote} label="Расходы по сделке" value={viewDeal.expenses == null ? null : formatMoney(viewDeal.expenses)} />
              {!(viewDeal.category === "arenda" && isClosedDeal(viewDeal.completed)) &&
                <DetailItem icon={Home} label="Стадия" value={viewDeal.stage} />}
              <DetailItem icon={CalendarDays} label="Дата обращения" value={viewDeal.date ? formatDateOnly(viewDeal.date) : null} />
              <DetailItem icon={CalendarDays} label={viewDeal.category === "arenda" ? "Дата оформления" : "Дата завершения"}
                value={viewDeal.completion_date ? formatDateOnly(viewDeal.completion_date) : null} />
              {isPomescheniya && <DetailItem icon={Briefcase} label="Меблировка" value={viewDeal.furniture} />}
            </CardSection>
            <CardSection title="Контакт">
              {viewDeal.client_id && viewDeal.client_table && (
                <LinkedRecordLink className="text-sm text-blue-600 hover:underline" href={clientListLink(
                  viewDeal.client_table === "clients_prodaja" ? "prodaja" : "arenda",
                  viewDeal.snapshot?.client_type, viewDeal.client_id,
                )}>Открыть клиента</LinkedRecordLink>
              )}
              {viewDeal.owner_id && viewDeal.owner_table ? (
                <LinkedRecordLink className="text-sm text-blue-600 hover:underline"
                  href={ownerListLink(viewDeal.owner_table.replace(/^owners_/, ""), viewDeal.owner_id)}>
                  Собственник · {viewDeal.owner_name || "Открыть карточку"}
                </LinkedRecordLink>
              ) : viewDeal.owner_name && <DetailItem icon={User} label="Собственник" value={viewDeal.owner_name} />}
              <DetailItem icon={Phone} label="Телефон" value={viewDeal.phone ? formatPhone(viewDeal.phone) : null} />
              <DetailItem icon={User} label="Кто будет проживать" value={viewDeal.who_lives} />
              <DetailItem icon={Users} label="Кол-во человек" value={viewDeal.people_count} />
              <DetailItem icon={User} label="Брокер" value={viewDeal.broker} />
            </CardSection>
            {(() => {
              const split = parseSplit(viewDeal.commission_split);
              if (!split) return null;
              return (
                <div className="bg-gray-50 rounded-xl p-4">
                  <p className="text-xs text-gray-500 mb-2 flex items-center gap-1"><Users className="w-3.5 h-3.5" />Совместная сделка — деление комиссии</p>
                  <div className="space-y-1.5">
                    {split.participants.map((p, i) => (
                      <div key={i} className="flex items-center justify-between gap-3 text-sm">
                        <span className="min-w-0 truncate text-gray-800">{p.name} <span className="text-gray-400">· {p.kind === "external" ? "внешний, " : ""}{p.role}</span></span>
                        <span className="shrink-0 tabular-nums text-gray-900"><b>{p.percent} %</b> · {formatMoney(p.amount)}</span>
                      </div>
                    ))}
                    <div className="flex items-center justify-between gap-3 text-sm border-t pt-1.5">
                      <span className="text-gray-800">Компания</span>
                      <span className="shrink-0 tabular-nums text-gray-900"><b>{split.company_percent} %</b> · {formatMoney(split.company_amount)}</span>
                    </div>
                  </div>
                </div>
              );
            })()}
            {viewDeal.notes && (
              <div className="bg-gray-50 rounded-xl p-4">
                <p className="text-xs text-gray-500 mb-1 flex items-center gap-1"><FileText className="w-3.5 h-3.5" />Заметки</p>
                <p className="text-sm text-gray-800 whitespace-pre-wrap">{viewDeal.notes}</p>
              </div>
            )}
            {(() => {
              const docs = (() => { try { const p = JSON.parse(viewDeal.documents || "[]"); return Array.isArray(p) ? p : []; } catch { return viewDeal.documents ? [{ name: viewDeal.documents, url: viewDeal.documents }] : []; } })();
              return docs.length ? (
                <div className="bg-gray-50 rounded-xl p-4">
                  <p className="text-xs text-gray-500 mb-2 flex items-center gap-1"><FileText className="w-3.5 h-3.5" />Документы</p>
                  <div className="space-y-1">
                    {docs.map((d: { name: string; url: string }, i: number) => (
                      <a key={i} href={fileViewHref(d.url)} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1.5 text-sm text-blue-600 hover:underline"><FileText className="w-3.5 h-3.5 shrink-0" />{d.name}</a>
                    ))}
                  </div>
                </div>
              ) : null;
            })()}
          </div>
        </div>
      </div>

      <ConfirmDialog
        open={!!activityDeleteTarget}
        title="Удаление записи"
        message={activityDeleteTarget ? "Удалить действие из журнала для этой сделки?" : ""}
        hint="Запись будет удалена без возможности восстановления."
        confirmLabel="Удалить"
        cancelLabel="Отмена"
        onConfirm={handleDeleteActivity}
        onCancel={() => setActivityDeleteTarget(null)}
      />
    </div>
  );
}
