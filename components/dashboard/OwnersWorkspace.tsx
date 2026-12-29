"use client";
import PartnerBadge from "@/components/PartnerBadge";

import { DataTable, TableFrame } from "@/components/ui/data-table";
import { Select, SelectOption } from "@/components/ui/select";
import { useEffect, useId, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ArrowUpRight, Building2, FileText, Filter, Link2, Plus, Search, X } from "lucide-react";
import { TableWhatsApp } from "@/components/ui/table-people";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import ConfirmDialog from "@/components/ConfirmDialog";
import ContextTasks from "@/components/ContextTasks";
import { LinkedRecordLink } from "@/components/LinkedCardNavigation";
import RecordPicker from "@/components/RecordPicker";
import FileUploader, { type AttachmentFile } from "@/components/FileUploader";
import PhoneInput, { formatPhone, phoneToWa } from "@/components/PhoneInput";
import { useEscapeKey } from "@/lib/use-escape";
import { useProfile, profileName } from "@/lib/profile-context";
import { OWNER_OBJECT_SOURCES } from "@/lib/crm-record-picker";
import { dealListLink, ownerListLink, propertyListLink } from "@/lib/notify-links";
import { fileViewHref } from "@/lib/file-links";
import { formatMoney, formatDateOnly } from "@/lib/format";
import { OWNER_OBJECT_TYPES, OWNER_PARTY_TYPES, OWNER_DIRECTION_STATUS_LABELS, OWNER_OBJECT_STATUS_FILTERS, readOwnerObjectDetails, type CrmOwner, type OwnerOfferCounts, type OwnerDeal, type OwnerObject } from "@/lib/crm-owners";
import { getInitials } from "@/lib/client-types";
import type { ActivityEntry } from "@/lib/activity";

const STATUS_STYLE: Record<keyof typeof OWNER_DIRECTION_STATUS_LABELS, { pill: string; dot: string }> = {
  active: { pill: "bg-green-50 text-green-700", dot: "bg-green-500" },
  paused: { pill: "bg-amber-50 text-amber-700", dot: "bg-amber-500" },
  archived: { pill: "bg-gray-100 text-gray-600", dot: "bg-gray-400" },
  completed: { pill: "bg-blue-50 text-blue-700", dot: "bg-blue-500" },
};

function OwnerStatus({ owner, direction = "" }: { owner: CrmOwner; direction?: string }) {
  const counts = owner.object_counts;
  const directions = [
    { key: "arenda", label: "Аренда" }, { key: "pokupka", label: "Продажа" }, { key: "unknown", label: "Без направления" },
  ] as const;
  const states: { key: keyof OwnerOfferCounts; label: string }[] = [
    { key: "active", label: "Свободно" }, { key: "paused", label: "Сдано" },
    { key: "completed", label: "Продано" }, { key: "archived", label: "Архив" },
  ];
  const archived = owner.status === "archived";
  if (!counts && !archived) return <span className="text-xs text-muted-foreground">—</span>;
  return <div className="space-y-1 text-xs leading-4">
    {archived && <span className="inline-flex min-h-7 items-center gap-1.5 rounded-md bg-gray-100 px-2 py-1 font-medium text-gray-600">
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-gray-400" />
      Собственник в архиве
    </span>}
    {counts?.total === 0 && <p className="flex min-h-7 items-center gap-1.5 text-muted-foreground">
      <Building2 aria-hidden="true" className="size-3.5 shrink-0" />
      Нет связанных объектов
    </p>}
    {directions.filter(group => !direction || direction === group.key).map(group => {
      const offer = counts?.directions[group.key];
      if (!offer || !states.some(state => offer[state.key] > 0)) return null;
      return <div key={group.key} className="flex flex-wrap items-start gap-x-2 gap-y-1">
        <span className="flex min-h-7 w-16 items-center font-medium text-muted-foreground" title={group.label}>
          {group.key === "unknown" ? "Не задано" : group.label}
        </span>
        <div className="flex min-w-0 flex-1 basis-32 flex-wrap gap-1">
          {states.filter(state => offer[state.key] > 0).map(state => {
            const style = STATUS_STYLE[state.key];
            const label = group.key === "pokupka" && state.key === "paused" ? "Занято" : state.label;
            return <span key={state.key} className={"inline-flex min-h-7 w-32 max-w-full items-center gap-1.5 rounded-md px-2 py-1 font-medium " + style.pill}>
              <span aria-hidden="true" className={"size-1.5 shrink-0 rounded-full " + style.dot} />
              <span>{label}</span>
              <span className="ml-auto border-l border-current/20 pl-1.5 text-right font-semibold tabular-nums">{offer[state.key]}</span>
            </span>;
          })}
        </div>
      </div>;
    })}
  </div>;
}

function ownerDocuments(raw: string | null): AttachmentFile[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw);
    return (Array.isArray(value) ? value : [value]).filter(
      item => item && typeof item.name === "string" && typeof item.url === "string",
    );
  } catch {
    return /^https?:\/\//i.test(raw) ? [{ name: "Документ", url: raw }] : [];
  }
}

async function requestJson(url: string, options?: RequestInit) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Не удалось выполнить запрос");
  return data;
}

export function OwnerEditor({ owner, onClose, onSaved }: { owner: CrmOwner | null; onClose: () => void; onSaved: (owner: CrmOwner) => void }) {
  const { allProfiles } = useProfile();
  const titleId = useId();
  const [name, setName] = useState(owner?.name ?? "");
  const [phone, setPhone] = useState(owner?.phone ?? "");
  const [partyType, setPartyType] = useState(owner?.party_type ?? "");
  const [source, setSource] = useState(owner?.source ?? "");
  const [broker, setBroker] = useState(owner?.broker_id ? String(owner.broker_id) : "");
  const [notes, setNotes] = useState(owner?.notes ?? "");
  const [documents, setDocuments] = useState(() => ownerDocuments(owner?.documents ?? null));
  const [documentsChanged, setDocumentsChanged] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEscapeKey(() => { if (!busy && !uploading) onClose(); });

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || uploading) return;
    if (!name.trim()) { setError("Укажите ФИО или название компании"); return; }
    setBusy(true);
    setError("");
    try {
      const body = {
        name, phone, party_type: partyType, source, notes,
        ...(broker !== String(owner?.broker_id ?? "") ? { broker_id: broker ? Number(broker) : null, clear_broker: !broker } : {}),
        ...(documentsChanged ? { documents } : {}),
      };
      const data: CrmOwner = await requestJson(owner ? "/api/owners/" + owner.id : "/api/owners", {
        method: owner ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      onSaved(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка сохранения");
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/50 p-0 sm:p-4">
      <form role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={save}
        className="flex max-h-dvh sm:max-h-[92dvh] w-full max-w-4xl flex-col border bg-card sm:rounded-2xl shadow-xl">
        <header className="shrink-0 flex items-center justify-between gap-3 border-b bg-card px-4 sm:px-6 py-4">
          <h2 id={titleId} className="text-xl font-semibold tracking-tight">{owner ? "Редактировать собственника" : "Новый собственник"}</h2>
          <Button type="button" size="icon" variant="ghost" onClick={onClose} disabled={busy || uploading}
            aria-label="Закрыть редактирование" title="Закрыть">
            <X aria-hidden="true" />
          </Button>
        </header>
        <div className="min-h-0 overflow-y-auto bg-gray-50/50 p-3 sm:p-4 grid content-start items-start gap-3 lg:grid-cols-2">
        <section className="rounded-xl border bg-card p-4 space-y-3">
        <h3 className="text-base font-semibold">Контактные данные</h3>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">ФИО или компания *<Input aria-required="true" aria-invalid={!!error && !name.trim()} value={name} onChange={e => setName(e.target.value)} /></label>
          <label className="grid gap-1 text-sm">Телефон<PhoneInput value={phone} onChange={setPhone} /></label>
          <label className="grid gap-1 text-sm">Тип
            <Select aria-label="Тип" value={partyType} onChange={setPartyType}>
              <SelectOption value="">Не указан</SelectOption>{OWNER_PARTY_TYPES.map(value => <SelectOption key={value}>{value}</SelectOption>)}
            </Select>
          </label>
          <label className="grid gap-1 text-sm">Источник<Input value={source} onChange={e => setSource(e.target.value)} /></label>
          <label className="grid gap-1 text-sm sm:col-span-2">Брокер
            <Select aria-label="Брокер" value={broker} onChange={setBroker}>
              <SelectOption value="">{owner?.broker && !owner.broker_id ? owner.broker : "Не назначен"}</SelectOption>
              {owner?.broker_id && !allProfiles.some(p => p.id === owner.broker_id && p.is_active) &&
                <SelectOption value={owner.broker_id}>{owner.broker || "Текущий брокер"}</SelectOption>}
              {allProfiles.filter(p => p.is_active).map(p => <SelectOption key={p.id} value={p.id}>{profileName(p) || p.username}</SelectOption>)}
            </Select>
          </label>
        </div>
        </section>
        <section className="rounded-xl border bg-card p-4 space-y-3">
        <h3 className="text-base font-semibold">Рабочая информация и документы</h3>
        <label className="grid gap-1 text-sm">Заметки
          <textarea rows={3} className="w-full rounded-lg border p-2" value={notes} onChange={e => setNotes(e.target.value)} />
        </label>
        <FileUploader unlinkOnly title="Документы" files={documents} onUploadStateChange={setUploading}
          onChange={files => { setDocuments(files); setDocumentsChanged(true); }} />
        </section>
        </div>
        <footer className="shrink-0 border-t bg-card px-4 py-3 sm:px-6">
          {error && <p role="alert" className="mb-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" disabled={busy || uploading} onClick={onClose}>Отмена</Button>
            <Button type="submit" variant="blue" disabled={busy || uploading}>{busy ? "Сохранение…" : "Сохранить"}</Button>
          </div>
        </footer>
      </form>
    </div>
  );
}

type OwnerRelations = { objects: OwnerObject[]; deals: OwnerDeal[] };

export function OwnerCard({ owner, editing, revision, onClose, onEdit, onChanged }: {
  owner: CrmOwner; editing: boolean; revision: number; onClose: () => void; onEdit: () => void; onChanged: () => void;
}) {
  const [relations, setRelations] = useState<OwnerRelations>();
  const [relationsError, setRelationsError] = useState("");
  const [history, setHistory] = useState<ActivityEntry[]>();
  const [historyError, setHistoryError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [linking, setLinking] = useState(false);
  const [objectDirection, setObjectDirection] = useState("");
  const [objectStatus, setObjectStatus] = useState("");
  const [unlink, setUnlink] = useState<OwnerObject | null>(null);
  const [reopen, setReopen] = useState<OwnerObject | null>(null);
  const role = useProfile().currentProfile?.role;
  const sources = role === "admin" || role === "manager" ? OWNER_OBJECT_SOURCES : OWNER_OBJECT_SOURCES.slice(0, 1);
  const documents = ownerDocuments(owner.documents);
  const visibleObjects = relations?.objects.filter(object =>
    (!objectDirection || (objectDirection === "unknown" ? !object.direction : (object.direction === objectDirection || object.direction === "both"))) &&
    (!objectStatus || (objectStatus === "archive" ? object.archived : object.status === objectStatus)));
  useEscapeKey(() => {
    if (busy) return;
    if (linking) { setLinking(false); setError(""); }
    else onClose();
  }, !unlink && !reopen && !editing);

  useEffect(() => {
    const ctrl = new AbortController();
    requestJson("/api/owners/" + owner.id + "?section=relations", { signal: ctrl.signal })
      .then(data => { if (!ctrl.signal.aborted) { setRelations(data); setRelationsError(""); } })
      .catch(e => { if (!ctrl.signal.aborted) setRelationsError(e.message); });
    return () => ctrl.abort();
  }, [owner.id, revision]);

  useEffect(() => {
    const ctrl = new AbortController();
    requestJson("/api/activity?client_table=owners&client_id=" + owner.id, { signal: ctrl.signal })
      .then(items => { if (!ctrl.signal.aborted) { setHistory(items); setHistoryError(""); } })
      .catch(() => { if (!ctrl.signal.aborted) setHistoryError("Не удалось загрузить историю"); });
    return () => ctrl.abort();
  }, [owner.id, revision]);

  const changeLink = async (action: "link" | "unlink" | "direction" | "reopen", source: string, objectId: string, direction?: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await requestJson("/api/owners/" + owner.id, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source, objectId, action, direction }),
      });
      setLinking(false);
      setUnlink(null);
      onChanged();
    } catch (e) {
      setUnlink(null);
      setError(e instanceof Error ? e.message : "Ошибка сохранения связи");
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-0 sm:p-4" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-label="Карточка собственника" className="flex max-h-dvh sm:max-h-[92dvh] w-full max-w-5xl flex-col border bg-card sm:rounded-2xl shadow-xl">
        <header className="relative shrink-0 flex flex-wrap items-start justify-between gap-3 border-b bg-card p-4 pr-12 sm:p-5 sm:pr-14">
          <div className="flex min-w-0 items-start gap-3">
            <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-xl bg-blue-50 font-semibold text-blue-700">{getInitials(owner.name)}</span>
            <div className="min-w-0 space-y-1">
              <h2 className="text-xl font-semibold tracking-tight break-words">{owner.name || "Без имени"}</h2>
              <PartnerBadge phone={owner.phone} />
              <p className="text-sm text-gray-500">{[owner.party_type, owner.source, owner.broker].filter(Boolean).join(" · ")}</p>
              <OwnerStatus owner={owner} />
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            {owner.phone && <a className="inline-flex min-h-8 items-center gap-1.5 rounded-lg border border-green-200 bg-green-50 px-3 text-sm font-medium text-green-700 hover:bg-green-100" href={"https://wa.me/" + phoneToWa(owner.phone)} target="_blank" rel="noreferrer">WhatsApp <ArrowUpRight className="size-3.5" /></a>}
            <Button size="sm" variant="outline" disabled={busy} onClick={onEdit}>Редактировать</Button>
          </div>
          <Button size="icon" variant="ghost" disabled={busy} onClick={onClose} aria-label="Закрыть карточку" className="absolute right-2 top-2 sm:right-4 sm:top-4"><X className="size-5" /></Button>
        </header>
        <div className="min-h-0 overflow-y-auto bg-gray-50/50 p-3 sm:p-4">
        <div className="grid gap-3 lg:grid-cols-[minmax(240px,1fr)_minmax(0,2fr)] lg:items-start">
          <div className="min-w-0 space-y-3 lg:col-start-2 lg:row-start-1">
          {owner.notes && <div className="rounded-xl border bg-card p-4"><h3 className="mb-2 text-base font-semibold text-gray-900">Рабочая информация</h3><p className="whitespace-pre-wrap text-sm">{owner.notes}</p></div>}
          <section className="space-y-3 rounded-xl border bg-card p-4">
            <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-base font-semibold">Связанные объекты{relations && <span className="ml-2 rounded-md bg-gray-100 px-2 py-0.5 text-xs text-gray-600 tabular-nums">{relations.objects.length}</span>}</h3>
              {!linking && <Button size="sm" variant="blue" disabled={busy} onClick={() => { setLinking(true); setError(""); }}>
                <Link2 className="size-4" />Связать объект
              </Button>}
            </div>
            {!!relations?.objects.length && <div className="flex flex-wrap gap-2">
              <Select aria-label="Направление связанных объектов" value={objectDirection} onChange={setObjectDirection}>
                <SelectOption value="">Все направления ({relations.objects.length})</SelectOption>
                <SelectOption value="arenda">Аренда</SelectOption>
                <SelectOption value="pokupka">Продажа</SelectOption>
                <SelectOption value="unknown">Без направления</SelectOption>
              </Select>
              <Select aria-label="Статус связанных объектов" value={objectStatus} onChange={setObjectStatus}>
                <SelectOption value="">Все статусы</SelectOption>
                <SelectOption value="Активно">Свободные</SelectOption>
                <SelectOption value="Сдано">Сданы</SelectOption>
                <SelectOption value="Продано">Проданы</SelectOption>
                <SelectOption value="archive">Архив</SelectOption>
              </Select>
            </div>}
            {linking && <RecordPicker endpoint={"/api/owners/" + owner.id + "?section=object-options"}
              categories={sources} categoryLabel="Источник объектов" confirmLabel="Связать выбранный объект" busy={busy}
              onConfirm={record => void changeLink("link", record.table === "objects" ? "krisha" : "ours", record.id)}
              onCancel={() => { setLinking(false); setError(""); }} />}
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            {relationsError ? <p role="alert" className="text-sm text-red-600">{relationsError}</p>
              : !relations?.objects.length && <p className="text-sm text-gray-500">{relations ? "Связанных объектов пока нет" : "Загрузка…"}</p>}
            {!!relations?.objects.length && !visibleObjects?.length && <p className="text-sm text-gray-500">По этим фильтрам объектов нет</p>}
            {visibleObjects?.map(object => (
              <div key={object.source + object.id} className="crm-tile relative cursor-pointer space-y-3 p-4 text-sm focus-within:border-blue-500">
                <div className="flex min-w-0 items-start gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-gray-50 text-gray-500"><Building2 className="size-5" /></span>
                  <div className="min-w-0 flex-1">
                    <LinkedRecordLink className="break-words font-semibold text-gray-900 hover:text-blue-700 hover:underline after:absolute after:inset-0 after:z-[1] after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-blue-500" href={object.source === "ours" ? propertyListLink(object.id) : "/dashboard/krisha?object=" + object.id}>{object.address || object.title || object.id}</LinkedRecordLink>
                    <p className="mt-1 text-xs text-gray-500 break-words">{[object.details || object.type, object.direction === "both" ? "Аренда и продажа" : object.direction === "arenda" ? "Аренда" : object.direction === "pokupka" ? "Продажа" : ""].filter(Boolean).join(" · ")}</p>
                  </div>
                  {(!!object.price || !!object.rentalPrice) && <div className="shrink-0 text-right text-xs"><p className="font-semibold tabular-nums">{formatMoney(object.price || 0)}{object.direction === "arenda" && "/мес"}</p>{object.direction === "both" && <p className="text-gray-500 tabular-nums">{formatMoney(object.rentalPrice || 0)}/мес</p>}</div>}
                  <span className={"shrink-0 max-w-[9rem] rounded-md px-2 py-1 text-xs font-medium " + (object.archived ? "bg-gray-100 text-gray-600" : object.status === "Активно" ? "bg-green-50 text-green-700" : "bg-blue-50 text-blue-700")}>{object.archived ? "Архив CRM" : object.status || "—"}</span>
                </div>
                {(object.source === "ours" || role === "admin" || role === "manager") && (
                  <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-2 [&>button]:relative [&>button]:z-10">
                    {!object.archived && object.status === "Активно" && !object.direction && (
                      <Select aria-label="Направление объекта" value="" disabled={busy}
                        onChange={value => void changeLink("direction", object.source, object.id, value)}>
                        <SelectOption value="">Указать направление</SelectOption>
                        <SelectOption value="arenda">Аренда</SelectOption>
                        <SelectOption value="pokupka">Продажа</SelectOption>
                      </Select>
                    )}
                    {!object.archived && object.status === "Сдано" &&
                      <Button size="sm" variant="outline" disabled={busy}
                        onClick={() => setReopen(object)}>Объект освободился</Button>}
                    <Button size="sm" variant="ghost" className="text-gray-500 hover:text-red-600" disabled={busy} onClick={() => setUnlink(object)}>Отвязать</Button>
                  </div>
                )}
              </div>
            ))}
          </section>
          <ContextTasks context={{ table: "owners", id: String(owner.id) }} name={owner.name} />
          <div className="grid items-start gap-3 sm:grid-cols-2">
          <section className="min-w-0 space-y-2 rounded-xl border bg-card p-3">
            <h3 className="text-base font-semibold">Документы</h3>
            {documents.length ? documents.map((doc, index) => <a key={index} className="flex items-center gap-2 rounded-lg border border-gray-100 px-3 py-2 text-sm text-blue-700 hover:bg-gray-50"
              href={fileViewHref(doc.url)} target="_blank" rel="noreferrer"><FileText className="size-4 shrink-0" /><span className="min-w-0 flex-1 break-words">{doc.name}</span><ArrowUpRight className="size-3.5 shrink-0" /></a>) : <p className="text-sm text-gray-500">Документов пока нет</p>}
          </section>
          <section className="min-w-0 space-y-2 break-words rounded-xl border bg-card p-3">
            <h3 className="text-base font-semibold">Сделки</h3>
            {relationsError ? <p role="alert" className="text-sm text-red-600">{relationsError}</p>
              : !relations?.deals.length && <p className="text-sm text-gray-500">{relations ? "Связанных сделок пока нет" : "Загрузка…"}</p>}
            {relations?.deals.map(deal => <LinkedRecordLink key={deal.type + deal.id} href={dealListLink(deal.type, deal.category, deal.id)}
              className="block text-sm text-blue-700 hover:underline">{[deal.title, formatDateOnly(deal.date), formatMoney(deal.amount)].filter(Boolean).join(" · ")}</LinkedRecordLink>)}
          </section>
          </div>
          </div>
          <aside className="min-w-0 space-y-3 lg:col-start-1 lg:row-start-1">
          <section className="space-y-3 rounded-xl border bg-card p-4">
            <h3 className="text-base font-semibold">Контакт и сопровождение</h3>
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8.5rem),1fr))] gap-2 text-sm">
              <div><dt className="text-xs text-gray-500">Телефон</dt><dd className="mt-1 font-medium">{owner.phone ? formatPhone(owner.phone) : "—"}</dd></div>
              <div><dt className="text-xs text-gray-500">Тип собственника</dt><dd className="mt-1 font-medium">{owner.party_type || "—"}</dd></div>
              <div><dt className="text-xs text-gray-500">Источник</dt><dd className="mt-1 font-medium break-words">{owner.source || "—"}</dd></div>
              <div><dt className="text-xs text-gray-500">Ответственный брокер</dt><dd className="mt-1 font-medium break-words">{owner.broker || "—"}</dd></div>
            </dl>
          </section>
          <section className="min-w-0 max-h-[42dvh] overflow-y-auto space-y-2 break-words rounded-xl border bg-card p-3">
            <h3 className="text-base font-semibold">Журнал действий</h3>
            {historyError ? <p role="alert" className="text-sm text-red-600">{historyError}</p>
              : !history?.length ? <p className="text-sm text-gray-500">{history ? "Записей пока нет" : "Загрузка…"}</p>
              : history.map(entry => (
                <div key={entry.id} className="rounded-lg border bg-slate-50 p-3 text-xs">
                  <p className="leading-relaxed"><strong className="font-semibold">{entry.actor_name || "Сотрудник"}</strong> · {entry.message}</p>
                  {entry.changes?.map(change => <p key={change.field} className="text-xs text-gray-600">{change.label} · {change.oldValue} → {change.newValue}</p>)}
                  <time className="text-xs text-gray-500">{formatDateOnly(entry.created_at)}</time>
                </div>
              ))}
          </section>
          </aside>
        </div>
        </div>
      </div>
      <ConfirmDialog open={!!reopen} title="Объект действительно освободился?"
        message={reopen?.title || reopen?.address || "Вернуть объект в доступные."}
        hint="Объект снова станет доступен для аренды и подбора." confirmLabel="Освободить объект"
        onCancel={() => setReopen(null)} onConfirm={() => { if (reopen) void changeLink("reopen", reopen.source, reopen.id); setReopen(null); }} />
      <ConfirmDialog open={!!unlink} title="Отвязать объект?" message={unlink?.title || "Убрать связь с этим собственником."}
        confirmLabel="Отвязать" onCancel={() => setUnlink(null)}
        onConfirm={() => unlink && changeLink("unlink", unlink.source, unlink.id)} />
    </div>
  );
}

export default function OwnersWorkspace() {
  const params = useSearchParams();
  const view = params.get("view") || "";
  const oldCategory = params.get("cat") || "";
  const [query, setQuery] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("");
  const [direction, setDirection] = useState("");
  const [sort, setSort] = useState("recent");
  const [broker, setBroker] = useState("");
  const { allProfiles } = useProfile();
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [pageData, setPageData] = useState<{ query: string; rows: CrmOwner[] }>();
  const [listError, setListError] = useState("");
  const [detail, setDetail] = useState<{ key: string; owner?: CrmOwner; error?: string }>();
  const [editor, setEditor] = useState<false | null | CrmOwner>(false);
  const listQuery = new URLSearchParams({ q: query, type: kind, status, direction, sort, broker, limit: "51", offset: String(offset) }).toString();
  const detailPath = view ? "/api/owners/" + encodeURIComponent(view) : "";
  const detailQuery = new URLSearchParams({ section: "profile", ...(oldCategory ? { category: oldCategory } : {}) });
  const detailKey = detailPath ? detailPath + "?" + detailQuery.toString() : "";
  const current = detail?.key === detailKey ? detail : undefined;
  const list = pageData?.query === listQuery ? pageData.rows.slice(0, 50) : undefined;
  const hasNext = pageData?.query === listQuery && pageData.rows.length > 50;
  // The scoped list already includes the full owner record.
  const listedOwner = view && !oldCategory ? list?.find(owner => String(owner.id) === view) : undefined;
  const currentOwner = current?.owner ?? listedOwner;

  useEffect(() => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      requestJson("/api/owners?" + listQuery, { signal: ctrl.signal })
        .then(data => { if (!ctrl.signal.aborted) { setPageData({ query: listQuery, rows: data }); setListError(""); } })
        .catch(e => { if (!ctrl.signal.aborted) setListError(e.message); });
    }, 200);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [listQuery, revision]);

  useEffect(() => {
    if (!detailKey) return;
    const ctrl = new AbortController();
    requestJson(detailKey, { signal: ctrl.signal })
      .then(({ owner }) => { if (!ctrl.signal.aborted) setDetail({ key: detailKey, owner }); })
      .catch(e => { if (!ctrl.signal.aborted) setDetail({ key: detailKey, error: e.message }); });
    return () => ctrl.abort();
  }, [detailKey, revision]);

  const refresh = () => { setRevision(rev => rev + 1); };
  const openOwner = (id: number) => window.history.replaceState(null, "", ownerListLink("owners", id));
  const closeOwner = () => {
    setDetail(undefined);
    window.history.replaceState(null, "", "/dashboard/owners");
  };
  return (
    <main className="space-y-3">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Собственники</h1>
        <Button variant="blue" onClick={() => setEditor(null)}><Plus className="size-4" /> Добавить собственника</Button>
      </header>
      <section className="crm-toolbar" aria-label="Фильтры собственников">
        <div className="flex w-full flex-wrap items-center gap-2">
        <div className="relative min-w-0 basis-full sm:flex-1 sm:basis-48">
          <Search aria-hidden="true" className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-gray-500" />
          <Input aria-label="Поиск собственника" placeholder="ФИО, телефон или адрес" className="h-9 bg-white pl-10 text-sm"
            value={query} onChange={e => { setOffset(0); setQuery(e.target.value); }} />
        </div>
        <Select className="w-auto max-w-full shrink-0" aria-label="Направление сделки" value={direction} onChange={next => { setOffset(0); setDirection(next); }}>
          <SelectOption value="">Все направления</SelectOption>
          <SelectOption value="arenda">Аренда</SelectOption>
          <SelectOption value="pokupka">Продажа</SelectOption>
          <SelectOption value="unknown">Без направления</SelectOption>
        </Select>
        <Select className="w-auto max-w-full shrink-0" aria-label="Состояние объектов" value={status} onChange={next => { setOffset(0); setStatus(next); }}>
          <SelectOption value="">Все состояния</SelectOption>
          {Object.entries(OWNER_OBJECT_STATUS_FILTERS).map(([value, label]) => <SelectOption key={value} value={value}>{label}</SelectOption>)}
        </Select>
        <Select className="w-auto max-w-full shrink-0" aria-label="Сортировка собственников" value={sort} onChange={next => { setOffset(0); setSort(next); }}>
          <SelectOption value="recent">Сначала новые</SelectOption>
          <SelectOption value="oldest">Сначала старые</SelectOption>
          <SelectOption value="name">По имени</SelectOption>
        </Select>
        <Button variant={showFilters || kind || broker ? "blue" : "outline"} aria-expanded={showFilters} onClick={() => setShowFilters(v => !v)} className="gap-1.5 shrink-0"><Filter className="size-4" /> Фильтры{(kind || broker) && <span className="size-1.5 rounded-full bg-current" />}</Button>
        </div>
        {showFilters && <div className="flex w-full flex-wrap items-center gap-2 border-t pt-3">
        <Select className="w-auto max-w-full" aria-label="Тип объекта" value={kind} onChange={next => { setOffset(0); setKind(next); }}>
          <SelectOption value="">Все типы объектов</SelectOption>
          {OWNER_OBJECT_TYPES.map(type => <SelectOption key={type}>{type}</SelectOption>)}
        </Select>
        <Select className="w-auto max-w-full" aria-label="Ответственный брокер" value={broker} onChange={next => { setOffset(0); setBroker(next); }}>
          <SelectOption value="">Все брокеры</SelectOption>
          {allProfiles.filter(profile => profile.is_active).map(profile => <SelectOption key={profile.id} value={profile.id}>{profileName(profile) || profile.username}</SelectOption>)}
        </Select>
          <Button variant="ghost" onClick={() => { setQuery(""); setKind(""); setBroker(""); setStatus(""); setDirection(""); setSort("recent"); setOffset(0); }}>Сбросить фильтры</Button>
        </div>}
      </section>
      {listError ? <p role="alert" className="text-sm text-red-600">{listError}</p> : (
        <TableFrame>
          <DataTable className="table-fixed min-w-[720px] text-left [&_thead_th]:normal-case [&_thead_th]:text-xs [&_thead_th]:tracking-normal">
            <colgroup><col className="w-[27%]" /><col className="w-[27%]" /><col className="w-[32%]" /><col className="w-[14%]" /></colgroup>
            <thead><tr>
              <th scope="col" className="md:left-0 md:z-20">Собственник</th>
              <th scope="col">Объекты / адрес</th>
              <th scope="col">Состояние объектов</th>
              <th scope="col">Брокер</th>
            </tr></thead>
            <tbody>
              {list?.map(owner => {
                const { address, jk, district } = readOwnerObjectDetails(owner);
                const location = owner.object_counts?.locations?.[0] || [address || district, jk].filter(Boolean).join(" · ");
                return <tr key={owner.id} onClick={() => openOwner(owner.id)} className="group cursor-pointer">
                  <td className="md:sticky md:left-0 md:z-[5] bg-card group-hover:bg-gray-50 md:border-r md:border-gray-100">
                    <div className="flex items-center gap-2.5">
                      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-blue-50 text-xs font-medium text-blue-700">{getInitials(owner.name)}</span>
                      <div className="min-w-0 flex-1">
                        <a href={ownerListLink("owners", owner.id)} onClick={e => {
                          e.stopPropagation();
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                          e.preventDefault();
                          openOwner(owner.id);
                        }} className="font-medium text-foreground hover:text-blue-600 hover:underline">{owner.name || "Без имени"}</a>
                        <p className="text-xs text-gray-500 tabular-nums">{owner.phone ? formatPhone(owner.phone) : "—"}</p>
                        <PartnerBadge phone={owner.phone} />
                        {owner.party_type && <p className="text-xs text-gray-500">{owner.party_type}</p>}
                      </div>
                      <div className="shrink-0" onClick={e => e.stopPropagation()}><TableWhatsApp phone={owner.phone} /></div>
                    </div>
                  </td>
                  <td className="break-words text-sm text-gray-800" title={owner.object_counts?.locations?.join(" · ") || location || undefined}>
                    {location && <p className="font-medium">{location}</p>}
                    {owner.object_counts ? <p className="mt-0.5 text-xs text-gray-500 tabular-nums">Объектов: {owner.object_counts.total}</p> : !location && "—"}
                  </td>
                  <td><OwnerStatus owner={owner} direction={direction} /></td>
                  <td className="break-words text-gray-600">{owner.broker || "—"}</td>
                </tr>;
              })}
              {!list?.length && <tr><td colSpan={4} className="px-4 py-8 text-center text-gray-500">{list ? "Собственники не найдены" : "Загрузка…"}</td></tr>}
            </tbody>
          </DataTable>
        </TableFrame>
      )}
      {(offset> 0 || hasNext) && <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>Назад</Button>
        <Button size="sm" variant="outline" disabled={!hasNext} onClick={() => setOffset(offset + 50)}>Далее</Button>
      </div>}
      {view && (currentOwner ? <OwnerCard key={currentOwner.id} owner={currentOwner} editing={editor !== false}
        revision={revision} onClose={closeOwner} onEdit={() => setEditor(currentOwner)} onChanged={refresh} /> : (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <div className="rounded-xl bg-white p-5"><p>{current?.error || "Загрузка карточки…"}</p>
            <Button size="sm" variant="outline" className="mt-3" onClick={closeOwner}>Закрыть</Button>
          </div>
        </div>
      ))}
      {editor !== false && <OwnerEditor owner={editor} onClose={() => setEditor(false)} onSaved={owner => {
        setEditor(false);
        setDetail({ key: "/api/owners/" + owner.id + "?section=profile", owner });
        setPageData(previous => previous && { ...previous, rows: previous.rows.map(row => row.id === owner.id ? owner : row) });
        refresh();
        openOwner(owner.id);
      }} />}
    </main>
  );
}
