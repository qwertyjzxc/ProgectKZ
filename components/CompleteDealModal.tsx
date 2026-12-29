"use client";
import ContractNumberField, { useContractNumber } from "@/components/ContractNumberField";
import { propertyPhotoImageProps } from "@/lib/property-photos";
import DatePicker from "@/components/DatePicker";
import RentalPeriodFields from "@/components/RentalPeriodFields";
import { Select, SelectOption } from "@/components/ui/select";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { X, Loader2, CheckCircle2, Plus, Trash2, Building2 } from "lucide-react";
import MoneyInput from "@/components/MoneyInput";
import FileUploader, { type AttachmentFile } from "@/components/FileUploader";
import { useDealObjectPreview } from "@/components/DealObjectSelection";
import { DEAL_OBJECT_CATEGORIES, parseDealObjectRef, type DealObjectRef } from "@/lib/deal-object-catalog";
import RecordPicker from "@/components/RecordPicker";
import { LinkedRecordLink } from "@/components/LinkedCardNavigation";
import { type RecordOption } from "@/lib/crm-record-picker";
import { ownerListLink, propertyListLink } from "@/lib/notify-links";
import type { ClientObjectItem } from "@/lib/client-objects";
import type { Client } from "@/lib/client-types";
import { useEscapeKey } from "@/lib/use-escape";
import { todayLocalISO, todayRuAlmaty, toISODate, formatMoney } from "@/lib/format";
import { readRentalPeriod } from "@/lib/rental-period";
import { useProfile, profileName } from "@/lib/profile-context";
import { PARTICIPANT_ROLES, computeSplit, cleanParticipants, validateParticipants, type ParticipantKind } from "@/lib/deal-split";

interface PartRow { profile_id?: number; kind: ParticipantKind; name: string; role: string; percent: string }

const pctOf = (v: string) => { const n = parseFloat(String(v).replace(",", ".")); return Number.isFinite(n) ? n : 0; };

import { PAYMENT_OPTIONS, RENT_PAYMENT_OPTIONS } from "@/lib/client-preferences";

type SelectedDealObject = {
  key: string;
  object: DealObjectRef;
  record: RecordOption;
  expectedOwnerId?: number;
  amount: string;
  commission: string;
  expenses: string;
  rentalStart: string;
  rentalEnd: string;
};

function objectKey(ref: DealObjectRef) {
  return (ref.source === "ours" ? "properties:" : "objects:") + ref.id;
}

function linkedRecord(item: ClientObjectItem): RecordOption | null {
  const ref = parseDealObjectRef(item.source, String(item.source === "ours" ? item.property_id : item.krisha_id));
  if (!ref || !item.is_active) return null;
  return {
    table: ref.source === "ours" ? "properties" : "objects", id: ref.id,
    title: item.title, address: [item.address, item.complex_name].filter(Boolean).join(" · "),
    detail: [item.address, item.district, item.complex_name].filter(Boolean).join(" · "),
    facts: [item.rooms, item.area, item.floor && item.floor + " эт.", item.district].filter(Boolean).join(" · "),
    imageUrl: item.image_url, price: item.price,
  };
}

function operationId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, value => value.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function SelectedObjectFields({ entry, number, category, disabled, onChange, onRemove }: {
  entry: SelectedDealObject; number: number; category: string; disabled: boolean;
  onChange: (patch: Partial<SelectedDealObject>) => void; onRemove: () => void;
}) {
  const preview = useDealObjectPreview(entry.object, category);
  const ownerId = preview?.data?.owner.id;
  useEffect(() => {
    if (ownerId !== entry.expectedOwnerId) onChange({ expectedOwnerId: ownerId });
  }, [ownerId, entry.expectedOwnerId, onChange]);
  const title = preview?.data?.address || entry.record.address || preview?.data?.title || entry.record.title;
  const href = entry.object.source === "ours" ? propertyListLink(entry.object.id) : "/dashboard/krisha?object=" + entry.object.id;
  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <div className="relative flex items-start gap-3 border-b bg-gray-50/60 p-3">
        <span className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-lg bg-gray-100 text-gray-400">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {entry.record.imageUrl ? <img src={propertyPhotoImageProps(entry.record.imageUrl, "thumb").src} alt="" className="size-full object-cover" /> : <Building2 className="size-5" />}
        </span>
        <div className="min-w-0 flex-1 space-y-1">
          <p className="text-xs text-gray-500">Объект {number} · {entry.object.source === "ours" ? "Наши объекты" : "Krisha.kz"}</p>
          <LinkedRecordLink href={href} className="block break-words text-sm font-semibold text-blue-700 hover:underline after:absolute after:inset-0 after:z-[1]" aria-label={"Открыть объект: " + title}>{title}</LinkedRecordLink>
          {entry.record.price ? <p className="text-xs text-gray-500">Цена в каталоге {formatMoney(entry.record.price)}{category === "arenda" && "/мес"}</p> : null}
          {!preview && <p role="status" className="text-xs text-gray-500">Проверяем собственника и доступность…</p>}
          {preview?.error && <p role="alert" className="text-xs text-red-700">{preview.error}</p>}
          {preview?.data && <p className="text-xs text-gray-600">Собственник · <LinkedRecordLink className="relative z-10 font-medium text-blue-700 hover:underline" href={ownerListLink("owners", preview.data.owner.id)}>{preview.data.owner.name}</LinkedRecordLink></p>}
        </div>
        <Button variant="ghost" size="icon-sm" className="relative z-10 text-gray-500 hover:text-red-600" disabled={disabled} onClick={onRemove} aria-label={"Убрать объект " + number}><Trash2 className="size-4" /></Button>
      </div>
      <fieldset disabled={disabled} className="space-y-3 p-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <label className="text-xs text-gray-500">Сумма сделки, ₸ *<MoneyInput value={entry.amount} onChange={amount => onChange({ amount })} placeholder="0" /></label>
          <label className="text-xs text-gray-500">Комиссия, ₸ *<MoneyInput value={entry.commission} onChange={commission => onChange({ commission })} placeholder="0" /></label>
          <label className="text-xs text-gray-500">Расходы, ₸<MoneyInput value={entry.expenses} onChange={expenses => onChange({ expenses })} placeholder="0" /></label>
        </div>
        {category === "arenda" && <RentalPeriodFields start={entry.rentalStart} end={entry.rentalEnd}
          onStart={value => onChange({ rentalStart: value })} onEnd={value => onChange({ rentalEnd: value })} />}
      </fieldset>
    </section>
  );
}

export default function CompleteDealModal({
  client,
  category,
  onClose,
  onDone,
}: {
  client: Client;
  category: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [pickerOpen, setPickerOpen] = useState(false);
  useEscapeKey(onClose, !pickerOpen);
  useEscapeKey(() => setPickerOpen(false), pickerOpen);
  const [linkedObjects, setLinkedObjects] = useState<ClientObjectItem[]>();
  const [loadingObjectsError, setLoadingObjectsError] = useState(false);
  const [objects, setObjects] = useState<SelectedDealObject[]>([]);
  const contractField = useContractNumber(category, "", true);
  const [contractDate, setContractDate] = useState("");
  const [contractStatus, setContractStatus] = useState("Не подписан");
  const [payment, setPayment] = useState("");
  const [brokerId, setBrokerId] = useState("");
  const [notes, setNotes] = useState("");
  const [documents, setDocuments] = useState<AttachmentFile[]>([]);
  const [uploadingDocuments, setUploadingDocuments] = useState(false);
  const [completionDate, setCompletionDate] = useState(todayLocalISO());
  const isRental = category === "arenda";
  const sideBySide = isRental && objects.length === 1;
  const completionLabel = isRental ? "Дата оформления" : "Дата завершения";
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const chosenKeys = new Set(objects.map(entry => objectKey(entry.object)));
  const linkedRecords = useMemo(() => (linkedObjects ?? []).map(linkedRecord).filter((record): record is RecordOption => !!record), [linkedObjects]);
  const sourceCategories = [
    { value: "client-selection", label: "Подборка клиента", placeholder: "Поиск в подборке", records: linkedRecords,
      emptyMessage: loadingObjectsError ? "Не удалось загрузить подборку клиента" : !linkedObjects ? "Загрузка подборки…" : "В подборке нет доступных объектов" },
    ...DEAL_OBJECT_CATEGORIES.map(option => ({ ...option, label: option.value === "objects" ? "Krisha.kz" : option.label })),
  ];
  const addObjects = (records: RecordOption[]) => {
    const entries: SelectedDealObject[] = [];
    const seen = new Set(chosenKeys);
    for (const record of records) {
      const object = parseDealObjectRef(record.table === "properties" ? "ours" : "krisha", record.id);
      if (!object || seen.has(objectKey(object))) continue;
      seen.add(objectKey(object));
      entries.push({ key: operationId(), object, record, amount: "", commission: "", expenses: "",
        rentalStart: objects[0]?.rentalStart || toISODate(todayRuAlmaty()), rentalEnd: objects[0]?.rentalEnd || "" });
    }
    setObjects(previous => [...previous, ...entries.filter(entry => !previous.some(current => objectKey(current.object) === objectKey(entry.object)))].slice(0, 20));
    setPickerOpen(false);
    setError("");
  };

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams({
      client_table: category === "prodaja" ? "clients_prodaja" : "clients_arenda",
      client_id: String(client.id),
    });
    fetch("/api/client-objects?" + params, { signal: controller.signal })
      .then(async res => {
        if (!res.ok) throw new Error("Ошибка подборки");
        const data = await res.json();
        if (data.migrationMissing) throw new Error("Миграция подборки не применена");
        const items = data.items as ClientObjectItem[];
        if (!controller.signal.aborted) setLinkedObjects(items);
      })
      .catch(() => { if (!controller.signal.aborted) setLoadingObjectsError(true); });
    return () => controller.abort();
  }, [category, client.id]);

  // Совместная сделка: участники делят комиссию агентства, остаток — компании
  const { allProfiles } = useProfile();
  const brokers = allProfiles.filter(p => p.is_active && profileName(p));
  const brokerOptions = brokers.map(p => {
    const name = profileName(p);
    const duplicate = brokers.some(other => other.id !== p.id && profileName(other) === name);
    return <SelectOption key={p.id} value={p.id}>{duplicate ? name + " · " + p.username : name}</SelectOption>;
  });
  const byId = brokers.find(p => p.id === client.broker_id);
  const assigned = byId ? [byId] : brokers.filter(p => client.broker && profileName(p) === client.broker);
  const effectiveBroker = assigned.length === 1 ? assigned[0].id : Number(brokerId) || null;
  const [joint, setJoint] = useState(false);
  const [parts, setParts] = useState<PartRow[]>([]);
  const commissionNum = objects.reduce((sum, entry) => sum + (Number(entry.commission) || 0), 0);
  const totalAmount = objects.reduce((sum, entry) => sum + (Number(entry.amount) || 0), 0);
  const totalPercent = parts.reduce((a, r) => a + pctOf(r.percent), 0);
  const companyPercent = Math.max(0, Math.round((100 - totalPercent) * 100) / 100);
  const previews = joint ? objects.map(entry => computeSplit(Number(entry.commission),
    parts.map(row => ({ ...row, percent: pctOf(row.percent) })))) : [];
  const companyAmount = previews.reduce((sum, split) => sum + split.company_amount, 0);

  const toggleJoint = (on: boolean) => {
    setJoint(on);
    if (on && parts.length === 0) {
      setParts([
        { kind: "employee", profile_id: effectiveBroker ?? undefined, name: profileName(brokers.find(p => p.id === effectiveBroker)), role: "Брокер", percent: "" },
        { kind: "employee", name: "", role: "Брокер", percent: "" },
      ]);
    }
  };
  const updatePart = (i: number, patch: Partial<PartRow>) => setParts(prev => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading || contractField.busy || uploadingDocuments) return;
    if (!completionDate) return setError(isRental ? "Укажите дату оформления аренды" : "Укажите дату завершения сделки");
    if (!objects.length) return setError("Добавьте хотя бы один объект сделки");
    if (!effectiveBroker) return setError("Выберите ответственного брокера");
    for (const [index, entry] of objects.entries()) {
      if (!entry.expectedOwnerId) return setError(`Объект ${index + 1}: проверьте доступность и связанного собственника`);
      const missing = [(!entry.amount.trim() || Number(entry.amount) <= 0) && "сумму", !entry.commission.trim() && "комиссию", isRental && !readRentalPeriod(entry.rentalStart, entry.rentalEnd) && "сроки аренды"].filter(Boolean);
      if (missing.length) return setError(`Объект ${index + 1}: заполните ${missing.join(", ")}`);
    }
    if (chosenKeys.size !== objects.length) return setError("Один объект можно выбрать только один раз");
    if (joint) {
      if (parts.some(r => !r.name.trim() && r.percent.trim())) return setError("Укажите имя участника или удалите строку");
      const splitError = validateParticipants(cleanParticipants(parts));
      if (splitError) return setError(splitError);
    }

    setLoading(true);
    setError("");

    try {
      const res = await fetch("/api/deals/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clientId: client.id,
          clientCategory: category,
          brokerId: effectiveBroker,
          objects: objects.map(entry => ({ key: entry.key, object: entry.object, expectedOwnerId: entry.expectedOwnerId,
            amount: Number(entry.amount), commission: Number(entry.commission), expenses: entry.expenses.trim() ? Number(entry.expenses) : null,
            ...(isRental ? { rentalStart: entry.rentalStart, rentalEnd: entry.rentalEnd } : {}),
          })),
          ...(joint ? { participants: parts } : {}),
          contract: contractField.value, contractAuto: contractField.automatic,
          contractDate,
          contractStatus,
          payment,
          completionDate,
          notes,
          documents,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data.error || res.statusText);
        return;
      }
      onDone();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Ошибка");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-0 sm:p-4 bg-black/50" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="complete-deal-title" className="flex w-full max-w-6xl h-dvh sm:h-auto sm:max-h-[92dvh] flex-col border bg-card sm:rounded-2xl shadow-xl" onClick={e => e.stopPropagation()}>
        <header inert={pickerOpen} className="flex shrink-0 items-start justify-between gap-3 border-b px-4 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 id="complete-deal-title" className="text-xl font-semibold tracking-tight">Завершить сделку</h2>
            <p className="mt-1 text-sm text-gray-500 break-words">{client.name || "Без имени"} · {category === "prodaja" ? "Продажа" : "Аренда"}</p>
          </div>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Закрыть окно завершения сделки"><X className="size-5" /></Button>
        </header>
        <form onSubmit={handleSubmit} inert={pickerOpen} className="flex min-h-0 flex-1 flex-col">
          <div className="min-h-0 flex-1 overflow-y-auto bg-gray-50/50 p-3 sm:p-4">
          <div className={"grid gap-3 items-start " + (sideBySide ? "lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]" : "grid-cols-1")}>
          <section className="min-w-0 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-base font-semibold">Объекты сделки{objects.length > 0 && <span className="ml-2 rounded-md bg-gray-100 px-2 py-0.5 text-xs tabular-nums text-gray-600">{objects.length}</span>}</h3>
              <Button size="sm" variant="blue" disabled={loading || objects.length >= 20} onClick={() => setPickerOpen(true)}><Plus className="size-4" />{objects.length ? "Добавить ещё" : "Выбрать объекты"}</Button>
            </div>
            {!objects.length && <p className="text-sm text-gray-500">Выберите один или несколько объектов для этой сделки.</p>}
            <div className="grid items-start gap-3 empty:hidden lg:grid-cols-[repeat(auto-fit,minmax(min(100%,28rem),1fr))]">
            {objects.map((entry, index) => <SelectedObjectFields key={entry.key} entry={entry} number={index + 1}
              category={category} disabled={loading}
              onChange={patch => setObjects(rows => rows.map(row => row.key === entry.key ? { ...row, ...patch } : row))}
              onRemove={() => setObjects(rows => rows.filter(row => row.key !== entry.key))} />)}
            </div>
            {objects.length > 1 && <div className="flex flex-wrap justify-between gap-3 rounded-xl border bg-card px-3 py-2 text-sm">
              <span>Сумма сделок <b className="tabular-nums">{formatMoney(totalAmount)}</b></span>
              <span>Комиссия <b className="tabular-nums">{formatMoney(commissionNum)}</b></span>
            </div>}
          </section>
          <div className="min-w-0 space-y-3">
          <section className="space-y-3 rounded-xl border bg-card p-4">
          <h3 className="text-base font-semibold">Договор и расчёты</h3>
          <div className={"grid grid-cols-1 sm:grid-cols-2 gap-3 " + (sideBySide ? "" : "lg:grid-cols-4")}>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Тип сделки</label>
              <p className="text-sm">{category === "prodaja" ? "Продажа" : "Аренда"}</p>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Ответственный брокер *</label>
              {assigned.length === 1 ? <p className="text-sm">{profileName(assigned[0])}</p> : (
                <Select aria-label="Ответственный брокер" value={brokerId} onChange={setBrokerId}
>
                  <SelectOption value="">Выберите сотрудника</SelectOption>
                  {brokerOptions}
                </Select>
              )}
            </div>
            <ContractNumberField field={contractField} />
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Дата договора</label>
              <DatePicker aria-label="Дата подписания договора" value={contractDate} onChange={setContractDate} />
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Статус договора</label>
              <Select aria-label="Статус договора" value={contractStatus} onChange={setContractStatus}>
                <SelectOption>Не подписан</SelectOption>
                <SelectOption>Подписан</SelectOption>
                <SelectOption>Расторгнут</SelectOption>
              </Select>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">Способ оплаты</label>
              <Select aria-label="Способ оплаты" value={payment} onChange={setPayment}>
                <SelectOption value="">— Не указано —</SelectOption>
                {(isRental ? RENT_PAYMENT_OPTIONS : PAYMENT_OPTIONS).map(o => <SelectOption key={o}>{o}</SelectOption>)}
              </Select>
            </div>
            <div>
              <label className="text-xs text-gray-500 mb-1 block">{completionLabel} *</label>
              <DatePicker aria-label={completionLabel} value={completionDate} onChange={setCompletionDate} />
            </div>
          </div>
          <div>
            <label htmlFor="deal-completion-notes" className="text-xs text-gray-500 mb-1 block">Комментарий</label>
            <textarea id="deal-completion-notes" value={notes} onChange={e => setNotes(e.target.value)}
              className="w-full rounded-lg border p-2 text-sm" rows={2} maxLength={5000} />
          </div>
          <FileUploader dealDocuments title="Документы сделки" files={documents} onChange={setDocuments}
            onUploadStateChange={setUploadingDocuments} />
          </section>

          <section className="rounded-xl border bg-card p-4 space-y-3">
            <label className="flex items-center gap-2 text-sm font-medium text-gray-800 cursor-pointer">
              <input type="checkbox" checked={joint} onChange={e => toggleJoint(e.target.checked)} className="w-4 h-4" />
              Совместная сделка
            </label>
            {joint && (
              <div className="space-y-3">
                <p className="text-xs text-gray-500">Процент считается от комиссии агентства. Остаток достаётся компании.</p>
                {parts.map((r, i) => {
                  const amt = previews.reduce((sum, split) => sum + split.participants[i].amount, 0);
                  return (
                    <div key={i} className="rounded-lg border bg-gray-50 p-3 space-y-2">
                      <div className="flex gap-2 items-center">
                        <Select value={r.kind} onChange={next => updatePart(i, { kind: next as ParticipantKind, name: "", profile_id: undefined })} className="w-32 shrink-0">
                          <SelectOption value="employee">Сотрудник</SelectOption>
                          <SelectOption value="external">Внешний</SelectOption>
                        </Select>
                        <div className="flex-1 min-w-0">
                          {r.kind === "employee" ? (
                            <Select aria-label="Сотрудник" value={r.profile_id ?? ""} onChange={value => {
                              const profile = brokers.find(p => p.id === Number(value));
                              updatePart(i, { profile_id: profile?.id, name: profileName(profile) });
                            }}>
                              <SelectOption value="">Выберите сотрудника</SelectOption>
                              {brokerOptions}
                            </Select>
                          ) : (
                            <Input value={r.name} onChange={e => updatePart(i, { name: e.target.value })} placeholder="Имя партнёра" className="text-sm" />
                          )}
                        </div>
                        <Button type="button" variant="ghost" size="icon" onClick={() => setParts(prev => prev.filter((_, idx) => idx !== i))} aria-label="Удалить участника">
                          <Trash2 className="w-4 h-4 text-gray-400" />
                        </Button>
                      </div>
                      <div className="flex flex-wrap gap-2 items-center">
                        <Select value={r.role} onChange={next => updatePart(i, { role: next })} className="flex-1 min-w-0">
                          {PARTICIPANT_ROLES.map(o => <SelectOption key={o}>{o}</SelectOption>)}
                        </Select>
                        <div className="flex items-center gap-1 shrink-0">
                          <Input value={r.percent} onChange={e => updatePart(i, { percent: e.target.value.replace(/[^\d.,]/g, "") })} inputMode="decimal" placeholder="0" className="text-sm w-20 text-right" />
                          <span className="text-sm text-gray-500">%</span>
                        </div>
                        <span className="text-sm font-medium text-gray-800 w-28 text-right tabular-nums shrink-0">{amt ? formatMoney(amt) : "—"}</span>
                      </div>
                    </div>
                  );
                })}
                <Button type="button" variant="outline" size="sm" onClick={() => setParts(prev => [...prev, { kind: "employee", name: "", role: "Брокер", percent: "" }])} className="gap-1">
                  <Plus className="w-4 h-4" />Добавить участника
                </Button>
                <div className={"flex items-center justify-between rounded-lg px-3 py-2 text-sm " + (totalPercent> 100 ? "bg-red-50 text-red-700" : "bg-blue-50 text-blue-800")}>
                  <span>Компания: <b>{totalPercent> 100 ? "—" : companyPercent + " %"}</b></span>
                  <b className="tabular-nums">{totalPercent> 100 ? "сумма больше 100%" : formatMoney(companyAmount)}</b>
                </div>
              </div>
            )}
          </section>
          </div>
          </div>
          </div>
          <footer className="shrink-0 border-t bg-card px-4 py-3 sm:px-6">
            {error && <p role="alert" className="mb-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-gray-500">Комиссия · выбранных объектов: {chosenKeys.size}</p>
                <p className="text-lg font-semibold tabular-nums">{formatMoney(commissionNum)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 ml-auto">
                <Button variant="outline" type="button" onClick={onClose}>Отмена</Button>
                <Button type="submit" variant="blue" disabled={loading || contractField.busy || uploadingDocuments}>
                  {loading ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
                  {loading ? "Сохраняем…" : "Завершить сделку"}
                </Button>
              </div>
            </div>
          </footer>
        </form>
        {pickerOpen && <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-3 sm:p-5" onMouseDown={event => { if (event.target === event.currentTarget) setPickerOpen(false); }}>
          <section role="dialog" aria-modal="true" aria-label="Выбрать объекты сделки" className="w-full max-w-4xl max-h-[92dvh] overflow-y-auto rounded-xl border bg-card shadow-xl">
            <header className="sticky top-0 z-10 flex items-center justify-between border-b bg-card px-4 py-3">
              <h2 className="text-base font-semibold">Выбор объектов</h2>
              <Button variant="ghost" size="icon" autoFocus aria-label="Закрыть выбор объектов" onClick={() => setPickerOpen(false)}><X className="size-4" /></Button>
            </header>
            <div className="p-3 sm:p-4">
              <RecordPicker endpoint={"/api/deals/complete?" + new URLSearchParams({ category })} categories={sourceCategories}
                categoryLabel="Источник объектов" confirmLabel="Добавить" busy={loading} blocked={chosenKeys} blockedLabel="Уже добавлен"
                maxSelection={20 - objects.length} onConfirmMultiple={addObjects} onCancel={() => setPickerOpen(false)} />
            </div>
          </section>
        </div>}
      </div>
    </div>
  );
}
