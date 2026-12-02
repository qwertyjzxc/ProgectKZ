"use client";

import { DataTable, TableFrame } from "@/components/ui/data-table";
import { Select, SelectOption } from "@/components/ui/select";
import { useEffect, useId, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Link2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import ConfirmDialog from "@/components/ConfirmDialog";
import ContextTasks from "@/components/ContextTasks";
import RecordPicker from "@/components/RecordPicker";
import DatePicker from "@/components/DatePicker";
import MoneyInput from "@/components/MoneyInput";
import FileUploader, { type AttachmentFile } from "@/components/FileUploader";
import PhoneInput, { formatPhone, phoneToWa } from "@/components/PhoneInput";
import { useEscapeKey } from "@/lib/use-escape";
import { useProfile, profileName } from "@/lib/profile-context";
import { OWNER_OBJECT_SOURCES } from "@/lib/crm-record-picker";
import { dealListLink, ownerListLink, propertyListLink } from "@/lib/notify-links";
import { fileViewHref } from "@/lib/file-links";
import { formatMoney, formatDateOnly, toISODate } from "@/lib/format";
import { OWNER_OBJECT_FIELDS, OWNER_OBJECT_TYPES, OWNER_PARTY_TYPES, OWNER_STATUS_LABELS, readOwnerObjectDetails, type CrmOwner, type OwnerDeal, type OwnerObject, type OwnerObjectField } from "@/lib/crm-owners";
import { CONDITIONS, CONTRACT_KINDS, FINISHING_TYPES, LOCATION_LINES, PREMISE_TYPES } from "@/lib/owner-types";
import { getInitials } from "@/lib/client-types";
import type { ActivityEntry } from "@/lib/activity";

const STATUS_STYLE: Record<CrmOwner["status"], string> = {
  active: "bg-green-50 text-green-700",
  paused: "bg-amber-50 text-amber-700",
  archived: "bg-muted text-muted-foreground",
};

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

function OwnerEditor({ owner, onClose, onSaved }: { owner: CrmOwner | null; onClose: () => void; onSaved: (owner: CrmOwner) => void }) {
  const { allProfiles } = useProfile();
  const titleId = useId();
  const [name, setName] = useState(owner?.name ?? "");
  const [phone, setPhone] = useState(owner?.phone ?? "");
  const [partyType, setPartyType] = useState(owner?.party_type ?? "");
  const [source, setSource] = useState(owner?.source ?? "");
  const [status, setStatus] = useState(owner?.status ?? "active");
  const [broker, setBroker] = useState(owner?.broker_id ? String(owner.broker_id) : "");
  const [notes, setNotes] = useState(owner?.notes ?? "");
  const [objectDetails, setObjectDetails] = useState(() => readOwnerObjectDetails(owner));
  const [detailsChanged, setDetailsChanged] = useState(false);
  const [documents, setDocuments] = useState(() => ownerDocuments(owner?.documents ?? null));
  const [documentsChanged, setDocumentsChanged] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEscapeKey(() => { if (!busy && !uploading) onClose(); });

  const setDetail = (field: OwnerObjectField, value: string) => {
    setObjectDetails(prev => ({ ...prev, [field]: value }));
    setDetailsChanged(true);
  };
  const detailInput = (field: OwnerObjectField) => (
    <label className="grid gap-1 text-sm">{OWNER_OBJECT_FIELDS[field]}
      <Input value={objectDetails[field] ?? ""} onChange={e => setDetail(field, e.target.value)} />
    </label>
  );
  const detailSelect = (field: OwnerObjectField, choices: readonly string[]) => {
    const current = objectDetails[field] ?? "";
    const options = current && !choices.includes(current) ? [...choices, current] : choices;
    return (
      <label className="grid gap-1 text-sm">{OWNER_OBJECT_FIELDS[field]}
        <Select aria-label={OWNER_OBJECT_FIELDS[field]} value={current} onChange={value => setDetail(field, value)}>
          <SelectOption value="">Не указано</SelectOption>
          {options.map(value => <SelectOption key={value}>{value}</SelectOption>)}
        </Select>
      </label>
    );
  };

  const save = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || uploading) return;
    setBusy(true);
    setError("");
    try {
      const body = {
        name, phone, party_type: partyType, source, status, notes,
        ...(broker !== String(owner?.broker_id ?? "") ? { broker_id: broker ? Number(broker) : null, clear_broker: !broker } : {}),
        ...(documentsChanged ? { documents } : {}),
        ...(detailsChanged ? { object_details: objectDetails } : {}),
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
    <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/50 p-4">
      <form role="dialog" aria-modal="true" aria-labelledby={titleId} onSubmit={save}
        className="w-full max-w-2xl max-h-[90vh] overflow-auto space-y-3 rounded-xl bg-card px-5 pb-5 shadow-xl">
        <header className="sticky top-0 z-10 -mx-5 flex items-center justify-between gap-3 border-b bg-card px-5 py-3">
          <h2 id={titleId} className="text-lg font-semibold">{owner ? "Редактировать собственника" : "Новый собственник"}</h2>
          <Button type="button" size="icon" variant="ghost" onClick={onClose} disabled={busy || uploading}
            aria-label="Закрыть редактирование" title="Закрыть">
            <X aria-hidden="true" />
          </Button>
        </header>
        <label className="block text-sm">ФИО или компания<Input required value={name} onChange={e => setName(e.target.value)} /></label>
        <label className="block text-sm">Телефон<PhoneInput value={phone} onChange={setPhone} /></label>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="grid gap-1 text-sm">Тип
            <Select aria-label="Тип" value={partyType} onChange={setPartyType}>
              <SelectOption value="">Не указан</SelectOption>{OWNER_PARTY_TYPES.map(value => <SelectOption key={value}>{value}</SelectOption>)}
            </Select>
          </label>
          <label className="grid gap-1 text-sm">Статус
            <Select aria-label="Статус" value={status} onChange={next => setStatus(next as CrmOwner["status"])}>
              {Object.entries(OWNER_STATUS_LABELS).map(([value, label]) => <SelectOption key={value} value={value}>{label}</SelectOption>)}
            </Select>
          </label>
          <label className="block text-sm">Источник<Input value={source} onChange={e => setSource(e.target.value)} /></label>
          <label className="grid gap-1 text-sm">Брокер
            <Select aria-label="Брокер" value={broker} onChange={setBroker}>
              <SelectOption value="">{owner?.broker && !owner.broker_id ? owner.broker : "Не назначен"}</SelectOption>
              {owner?.broker_id && !allProfiles.some(p => p.id === owner.broker_id && p.is_active) &&
                <SelectOption value={owner.broker_id}>{owner.broker || "Текущий брокер"}</SelectOption>}
              {allProfiles.filter(p => p.is_active).map(p => <SelectOption key={p.id} value={p.id}>{profileName(p) || p.username}</SelectOption>)}
            </Select>
          </label>
        </div>
        <fieldset className="space-y-2 rounded-xl border p-3">
          <legend className="px-1 font-medium">Сведения об объекте</legend>
          <p className="text-xs text-muted-foreground">Эти поля сохраняются в карточке собственника. Привязка к каталогу по желанию.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            {detailSelect("type", OWNER_OBJECT_TYPES)}
            {detailInput("address")}
            {detailInput("district")}
            {objectDetails.type !== "Участок" && detailInput("jk")}
            {(!objectDetails.type || objectDetails.type === "Квартира" || objectDetails.type === "Дом") && detailInput("rooms")}
            {objectDetails.type === "Дом" ? <>{detailInput("house_area")}{detailInput("land_area")}</> : detailInput("area")}
            {objectDetails.type === "Участок" && detailSelect("area_unit", ["сот", "га"])}
            {objectDetails.type === "Помещение" && <>
              {detailSelect("premise_type", PREMISE_TYPES)}
              {detailSelect("finishing", FINISHING_TYPES)}
            </>}
            {(objectDetails.type === "Помещение" || Boolean(objectDetails.location_line)) &&
              detailSelect("location_line", LOCATION_LINES)}
            {detailSelect("condition", CONDITIONS)}
            <label className="grid gap-1 text-sm">Цена, ₸<MoneyInput value={objectDetails.price ?? ""} onChange={value => setDetail("price", value)} /></label>
            <label className="grid gap-1 text-sm">Дата обращения
              <DatePicker aria-label="Дата обращения" value={toISODate(objectDetails.date ?? "") ?? ""} onChange={value => setDetail("date", value)} />
            </label>
            {detailInput("contract_type")}
            {detailSelect("contract_kind", CONTRACT_KINDS)}
          </div>
        </fieldset>
        <label className="block text-sm">Рабочая информация
          <textarea rows={3} className="w-full rounded-lg border p-2" value={notes} onChange={e => setNotes(e.target.value)} />
        </label>
        <FileUploader unlinkOnly title="Документы" files={documents} onUploadStateChange={setUploading}
          onChange={files => { setDocuments(files); setDocumentsChanged(true); }} />
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy || uploading} onClick={onClose}>Отмена</Button>
          <Button type="submit" variant="blue" disabled={busy || uploading}>{busy ? "Сохранение…" : "Сохранить"}</Button>
        </div>
      </form>
    </div>
  );
}

type OwnerRelations = { objects: OwnerObject[]; deals: OwnerDeal[] };

function OwnerCard({ owner, editing, revision, onClose, onEdit, onChanged }: {
  owner: CrmOwner; editing: boolean; revision: number; onClose: () => void; onEdit: () => void; onChanged: () => void;
}) {
  const [relations, setRelations] = useState<OwnerRelations>();
  const [relationsError, setRelationsError] = useState("");
  const [history, setHistory] = useState<ActivityEntry[]>();
  const [historyError, setHistoryError] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [linking, setLinking] = useState(false);
  const [unlink, setUnlink] = useState<OwnerObject | null>(null);
  const role = useProfile().currentProfile?.role;
  const sources = role === "admin" || role === "manager" ? OWNER_OBJECT_SOURCES : OWNER_OBJECT_SOURCES.slice(0, 1);
  const documents = ownerDocuments(owner.documents);
  const details = Object.entries(readOwnerObjectDetails(owner)).filter(([, value]) => value.trim());
  const legacyStatus = owner.legacy_data?.status;
  const previousStatus = typeof legacyStatus === "string" ? legacyStatus.trim() : "";
  useEscapeKey(() => {
    if (busy) return;
    if (linking) { setLinking(false); setError(""); }
    else onClose();
  }, !unlink && !editing);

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

  const changeLink = async (action: "link" | "unlink", source: string, objectId: string) => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await requestJson("/api/owners/" + owner.id, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ source, objectId, action }),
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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={e => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="w-full max-w-3xl max-h-[92vh] overflow-auto rounded-xl bg-white shadow-xl">
        <header className="sticky top-0 z-10 flex flex-wrap items-start justify-between gap-2 border-b bg-white p-4">
          <div>
            <h2 className="text-xl font-semibold">{owner.name || "Без имени"}</h2>
            <p className="text-sm text-gray-500">{[OWNER_STATUS_LABELS[owner.status], owner.party_type, owner.source, owner.broker].filter(Boolean).join(" · ")}</p>
            {owner.phone && <a className="text-sm text-green-700 hover:underline" href={"https://wa.me/" + phoneToWa(owner.phone)} target="_blank" rel="noreferrer">{owner.phone} · WhatsApp</a>}
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={busy} onClick={onEdit}>Редактировать</Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={onClose}>Закрыть</Button>
          </div>
        </header>
        <div className="space-y-4 p-4">
          {owner.notes && <p className="whitespace-pre-wrap text-sm">{owner.notes}</p>}
          {(details.length > 0 || previousStatus) && <section className="space-y-2 rounded-xl border p-3">
            <h3 className="font-semibold">Сведения об объекте</h3>
            <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-3">
              {details.map(([key, value]) => (
                <div key={key} className="min-w-0 break-words">
                  <dt className="text-gray-500">{OWNER_OBJECT_FIELDS[key as OwnerObjectField]}</dt>
                  <dd>{key === "date" ? formatDateOnly(value) : value}</dd>
                </div>
              ))}
              {previousStatus && <div>
                <dt className="text-gray-500">Статус из прежней карточки</dt>
                <dd>{previousStatus}</dd>
              </div>}
            </dl>
          </section>}
          <section className="space-y-2 rounded-xl border p-3">
            <div className="flex justify-between gap-2"><h3 className="font-semibold">Связанные объекты</h3>
              {!linking && <Button size="sm" variant="blue" disabled={busy} onClick={() => { setLinking(true); setError(""); }}>
                <Link2 className="size-4" />Связать объект
              </Button>}
            </div>
            {linking && <RecordPicker endpoint={"/api/owners/" + owner.id + "?section=object-options"}
              categories={sources} categoryLabel="Источник объектов" confirmLabel="Связать выбранный объект" busy={busy}
              onConfirm={record => void changeLink("link", record.table === "objects" ? "krisha" : "ours", record.id)}
              onCancel={() => { setLinking(false); setError(""); }} />}
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            {relationsError ? <p role="alert" className="text-sm text-red-600">{relationsError}</p>
              : !relations?.objects.length && <p className="text-sm text-gray-500">{relations ? "Связанных объектов пока нет" : "Загрузка…"}</p>}
            {relations?.objects.map(object => (
              <div key={object.source + object.id} className="flex flex-wrap items-center justify-between gap-2 border-t pt-2 text-sm">
                <div>
                  <a className="text-blue-700 hover:underline" href={object.source === "ours" ? propertyListLink(object.id) : "/dashboard/krisha?object=" + object.id}>{object.title || object.address || object.id}</a>
                  <p className="text-xs text-gray-500">{[object.type, object.address, object.active ? "Активен" : "Неактивен"].filter(Boolean).join(" · ")}</p>
                </div>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => setUnlink(object)}>Отвязать</Button>
              </div>
            ))}
          </section>
          <ContextTasks context={{ table: "owners", id: String(owner.id) }} name={owner.name} />
          <section className="space-y-2 rounded-xl border p-3">
            <h3 className="font-semibold">Документы</h3>
            {documents.length ? documents.map((doc, index) => <a key={index} className="block text-sm text-blue-700 hover:underline"
              href={fileViewHref(doc.url)} target="_blank" rel="noreferrer">{doc.name}</a>) : <p className="text-sm text-gray-500">Документов пока нет</p>}
          </section>
          <section className="space-y-2 rounded-xl border p-3">
            <h3 className="font-semibold">Сделки</h3>
            {relationsError ? <p role="alert" className="text-sm text-red-600">{relationsError}</p>
              : !relations?.deals.length && <p className="text-sm text-gray-500">{relations ? "Связанных сделок пока нет" : "Загрузка…"}</p>}
            {relations?.deals.map(deal => <a key={deal.type + deal.id} href={dealListLink(deal.type, deal.category, deal.id)}
              className="block text-sm text-blue-700 hover:underline">{[deal.title, formatDateOnly(deal.date), formatMoney(deal.amount)].filter(Boolean).join(" · ")}</a>)}
          </section>
          <section className="space-y-2 rounded-xl border p-3">
            <h3 className="font-semibold">Журнал действий</h3>
            {historyError ? <p role="alert" className="text-sm text-red-600">{historyError}</p>
              : !history?.length ? <p className="text-sm text-gray-500">{history ? "Записей пока нет" : "Загрузка…"}</p>
              : history.map(entry => (
                <div key={entry.id} className="border-t pt-2 text-sm">
                  <p>{entry.actor_name || "Сотрудник"} · {entry.message}</p>
                  {entry.changes?.map(change => <p key={change.field} className="text-xs text-gray-600">{change.label} · {change.oldValue} → {change.newValue}</p>)}
                  <time className="text-xs text-gray-500">{formatDateOnly(entry.created_at)}</time>
                </div>
              ))}
          </section>
        </div>
      </div>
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
  const [kind, setKind] = useState("");
  const [status, setStatus] = useState("active");
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [list, setList] = useState<CrmOwner[]>();
  const [listError, setListError] = useState("");
  const [detail, setDetail] = useState<{ key: string; owner?: CrmOwner; error?: string }>();
  const [editor, setEditor] = useState<false | null | CrmOwner>(false);
  const listQuery = new URLSearchParams({ q: query, type: kind, status, limit: "50", offset: String(offset) }).toString();
  const detailPath = view ? "/api/owners/" + encodeURIComponent(view) : "";
  const detailQuery = new URLSearchParams({ section: "profile", ...(oldCategory ? { category: oldCategory } : {}) });
  const detailKey = detailPath ? detailPath + "?" + detailQuery.toString() : "";
  const current = detail?.key === detailKey ? detail : undefined;
  // The scoped list already includes the full owner record.
  const listedOwner = view && !oldCategory ? list?.find(owner => String(owner.id) === view) : undefined;
  const currentOwner = current?.owner ?? listedOwner;

  useEffect(() => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      requestJson("/api/owners?" + listQuery, { signal: ctrl.signal })
        .then(data => { if (!ctrl.signal.aborted) { setList(data); setListError(""); } })
        .catch(e => { if (!ctrl.signal.aborted) setListError(e.message); });
    }, 200);
    return () => { clearTimeout(timer); ctrl.abort(); };
  }, [listQuery, revision]);

  useEffect(() => {
    if (!detailKey || currentOwner) return;
    const ctrl = new AbortController();
    requestJson(detailKey, { signal: ctrl.signal })
      .then(({ owner }) => { if (!ctrl.signal.aborted) setDetail({ key: detailKey, owner }); })
      .catch(e => { if (!ctrl.signal.aborted) setDetail({ key: detailKey, error: e.message }); });
    return () => ctrl.abort();
  }, [detailKey, currentOwner]);

  const refresh = () => setRevision(rev => rev + 1);
  const openOwner = (id: number) => window.history.replaceState(null, "", ownerListLink("owners", id));
  const closeOwner = () => {
    setDetail(undefined);
    window.history.replaceState(null, "", "/dashboard/owners");
  };
  return (
    <main className="space-y-4 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Собственники</h1>
        <Button variant="blue" onClick={() => setEditor(null)}>Добавить собственника</Button>
      </header>
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Поиск собственника" placeholder="ФИО, телефон или адрес" className="max-w-xs"
          value={query} onChange={e => { setOffset(0); setQuery(e.target.value); }} />
        <Select className="w-full sm:w-auto" aria-label="Статус собственника" value={status} onChange={next => { setOffset(0); setStatus(next); }}>
          <SelectOption value="">Все статусы</SelectOption>
          {Object.entries(OWNER_STATUS_LABELS).map(([value, label]) => <SelectOption key={value} value={value}>{label}</SelectOption>)}
        </Select>
        <Select className="w-full sm:w-auto" aria-label="Тип объекта" value={kind} onChange={next => { setOffset(0); setKind(next); }}>
          <SelectOption value="">Все типы объектов</SelectOption>
          {OWNER_OBJECT_TYPES.map(type => <SelectOption key={type}>{type}</SelectOption>)}
        </Select>
      </div>
      {listError ? <p role="alert" className="text-sm text-red-600">{listError}</p> : (
        <TableFrame>
          <DataTable className="min-w-[760px] text-left">
            <thead><tr>
              <th scope="col" className="left-0 z-20">Собственник</th>
              <th scope="col">Телефон</th>
              <th scope="col">Адрес / ЖК</th>
              <th scope="col">Брокер</th>
              <th scope="col">Статус</th>
            </tr></thead>
            <tbody>
              {list?.map(owner => {
                const { address, jk, district } = readOwnerObjectDetails(owner);
                const location = [address || district, jk].filter(Boolean).join(" · ");
                return <tr key={owner.id} onClick={() => openOwner(owner.id)} className="group cursor-pointer">
                  <td className="sticky left-0 z-[5] bg-card group-hover:bg-inherit!">
                    <div className="flex items-center gap-2.5">
                      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-blue-50 text-xs font-medium text-blue-700">{getInitials(owner.name)}</span>
                      <div className="min-w-0">
                        <a href={ownerListLink("owners", owner.id)} onClick={e => {
                          e.stopPropagation();
                          if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                          e.preventDefault();
                          openOwner(owner.id);
                        }} className="font-medium text-foreground hover:text-blue-600 hover:underline">{owner.name || "Без имени"}</a>
                        {owner.party_type && <p className="text-xs text-gray-500">{owner.party_type}</p>}
                      </div>
                    </div>
                  </td>
                  <td className="whitespace-nowrap text-gray-600">{owner.phone ? formatPhone(owner.phone) : "—"}</td>
                  <td className="text-gray-600"><span className="block max-w-72 truncate" title={location || undefined}>{location || "—"}</span></td>
                  <td className="text-gray-600">{owner.broker || "—"}</td>
                  <td><span className={"inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium " + STATUS_STYLE[owner.status]}>
                    <span className="size-1.5 rounded-full bg-current" />{OWNER_STATUS_LABELS[owner.status]}
                  </span></td>
                </tr>;
              })}
              {!list?.length && <tr><td colSpan={5} className="px-4 py-8 text-center text-gray-500">{list ? "Собственники не найдены" : "Загрузка…"}</td></tr>}
            </tbody>
          </DataTable>
        </TableFrame>
      )}
      {(offset> 0 || list?.length === 50) && <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>Назад</Button>
        <Button size="sm" variant="outline" disabled={list?.length !== 50} onClick={() => setOffset(offset + 50)}>Далее</Button>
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
        setList(previous => previous?.map(row => row.id === owner.id ? owner : row));
        refresh();
        openOwner(owner.id);
      }} />}
    </main>
  );
}
