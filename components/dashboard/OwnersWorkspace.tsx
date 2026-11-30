"use client";

import { DataTable, TableFrame } from "@/components/ui/data-table";
import { Select, SelectOption } from "@/components/ui/select";
import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import ConfirmDialog from "@/components/ConfirmDialog";
import ContextTasks from "@/components/ContextTasks";
import DealCatalogLookup from "@/components/DealCatalogLookup";
import FileUploader, { type AttachmentFile } from "@/components/FileUploader";
import PhoneInput, { formatPhone, phoneToWa } from "@/components/PhoneInput";
import { useEscapeKey } from "@/lib/use-escape";
import { useProfile, profileName } from "@/lib/profile-context";
import { dealListLink, ownerListLink, propertyListLink } from "@/lib/notify-links";
import { fileViewHref } from "@/lib/file-links";
import { formatMoney, formatDateOnly } from "@/lib/format";
import { OWNER_OBJECT_TYPES, OWNER_PARTY_TYPES, OWNER_STATUS_LABELS, type CrmOwner, type OwnerDeal, type OwnerObject } from "@/lib/crm-owners";
import { getInitials } from "@/lib/client-types";
import type { ActivityEntry } from "@/lib/activity";

const LEGACY_FIELDS = {
  address: "Адрес", district: "Район", jk: "ЖК", rooms: "Комнаты", area: "Площадь",
  house_area: "Площадь дома", land_area: "Площадь участка", area_unit: "Единица площади",
  price: "Цена", contract_type: "Тип договора", contract_kind: "Вид договора", condition: "Состояние",
  premise_type: "Тип помещения", finishing: "Отделка", location_line: "Расположение",
  status: "Статус", date: "Дата обращения",
};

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

function OwnerEditor({ owner, onClose, onSaved }: { owner: CrmOwner | null; onClose: () => void; onSaved: (id: number) => void }) {
  const { allProfiles } = useProfile();
  const [name, setName] = useState(owner?.name ?? "");
  const [phone, setPhone] = useState(owner?.phone ?? "");
  const [partyType, setPartyType] = useState(owner?.party_type ?? "");
  const [source, setSource] = useState(owner?.source ?? "");
  const [status, setStatus] = useState(owner?.status ?? "active");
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
    setBusy(true);
    setError("");
    try {
      const body = {
        name, phone, party_type: partyType, source, status, notes,
        ...(broker !== String(owner?.broker_id ?? "") ? { broker_id: broker ? Number(broker) : null, clear_broker: !broker } : {}),
        ...(documentsChanged ? { documents } : {}),
      };
      const data: CrmOwner = await requestJson(owner ? "/api/owners/" + owner.id : "/api/owners", {
        method: owner ? "PUT" : "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      onSaved(data.id);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка сохранения");
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 z-[65] flex items-center justify-center bg-black/50 p-4">
      <form onSubmit={save} className="w-full max-w-lg max-h-[90vh] overflow-auto space-y-3 rounded-xl bg-white p-5 shadow-xl">
        <h2 className="text-lg font-semibold">{owner ? "Редактировать собственника" : "Новый собственник"}</h2>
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
        <label className="block text-sm">Рабочая информация
          <textarea rows={3} className="w-full rounded-lg border p-2" value={notes} onChange={e => setNotes(e.target.value)} />
        </label>
        <FileUploader unlinkOnly title="Документы" files={documents} onUploadStateChange={setUploading}
          onChange={files => { setDocuments(files); setDocumentsChanged(true); }} />
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy || uploading} onClick={onClose}>Отмена</Button>
          <Button type="submit" disabled={busy || uploading}>{busy ? "Сохранение…" : "Сохранить"}</Button>
        </div>
      </form>
    </div>
  );
}

type OwnerCardData = { owner: CrmOwner; objects: OwnerObject[]; deals: OwnerDeal[]; canViewDeals: boolean };

function OwnerCard({ data, onClose, onEdit, onChanged }: {
  data: OwnerCardData; onClose: () => void; onEdit: () => void; onChanged: () => void;
}) {
  const { owner, objects, deals } = data;
  const [history, setHistory] = useState<ActivityEntry[]>();
  const [historyError, setHistoryError] = useState("");
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [linking, setLinking] = useState(false);
  const [unlink, setUnlink] = useState<OwnerObject | null>(null);
  const documents = ownerDocuments(owner.documents);
  const legacy = Object.entries(LEGACY_FIELDS).filter(([key]) => owner.legacy_data?.[key] != null && owner.legacy_data[key] !== "");
  useEscapeKey(() => { if (!busy) onClose(); }, !unlink);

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
      setRevision(value => value + 1);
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
          <section className="space-y-2 rounded-xl border p-3">
            <div className="flex justify-between gap-2"><h3 className="font-semibold">Объекты</h3>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => setLinking(!linking)}>{linking ? "Свернуть поиск" : "Связать объект"}</Button>
            </div>
            {linking && !busy && <DealCatalogLookup onSelect={hit => void changeLink("link", hit.ref.source, hit.ref.id)} />}
            {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
            {objects.length === 0 && <p className="text-sm text-gray-500">Связанных объектов пока нет</p>}
            {objects.map(object => (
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
          {data.canViewDeals && <section className="space-y-2 rounded-xl border p-3">
            <h3 className="font-semibold">Сделки</h3>
            {!deals.length && <p className="text-sm text-gray-500">Связанных сделок пока нет</p>}
            {deals.map(deal => <a key={deal.type + deal.id} href={dealListLink(deal.type, deal.category, deal.id)}
              className="block text-sm text-blue-700 hover:underline">{[deal.title, formatDateOnly(deal.date), formatMoney(deal.amount)].filter(Boolean).join(" · ")}</a>)}
          </section>}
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
          {legacy.length> 0 && <details className="rounded-xl border p-3">
            <summary className="font-semibold">Данные из прежней карточки</summary>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
              {legacy.map(([key, label]) => <div key={key}><dt className="text-gray-500">{label}</dt><dd>{String(owner.legacy_data?.[key])}</dd></div>)}
            </dl>
          </details>}
        </div>
      </div>
      <ConfirmDialog open={!!unlink} title="Отвязать объект?" message={unlink?.title || "Убрать связь с этим собственником."}
        confirmLabel="Отвязать" onCancel={() => setUnlink(null)}
        onConfirm={() => unlink && changeLink("unlink", unlink.source, unlink.id)} />
    </div>
  );
}

export default function OwnersWorkspace() {
  const router = useRouter();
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
  const [detail, setDetail] = useState<{ key: string; data?: OwnerCardData; error?: string }>();
  const [editor, setEditor] = useState<false | null | CrmOwner>(false);
  const listQuery = new URLSearchParams({ q: query, type: kind, status, limit: "50", offset: String(offset) }).toString();
  const detailKey = view ? "/api/owners/" + encodeURIComponent(view) + (oldCategory ? "?category=" + encodeURIComponent(oldCategory) : "") : "";
  const current = detail?.key === detailKey ? detail : undefined;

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
    if (!detailKey) return;
    const ctrl = new AbortController();
    requestJson(detailKey, { signal: ctrl.signal })
      .then(data => { if (!ctrl.signal.aborted) setDetail({ key: detailKey, data }); })
      .catch(e => { if (!ctrl.signal.aborted) setDetail({ key: detailKey, error: e.message }); });
    return () => ctrl.abort();
  }, [detailKey, revision]);

  const refresh = () => setRevision(rev => rev + 1);
  const openOwner = (id: number) => router.replace(ownerListLink("owners", id), { scroll: false });
  return (
    <main className="space-y-4 p-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Собственники</h1>
        <Button onClick={() => setEditor(null)}>Добавить собственника</Button>
      </header>
      <div className="flex flex-wrap gap-2">
        <Input aria-label="Поиск собственника" placeholder="ФИО, компания или телефон" className="max-w-xs"
          value={query} onChange={e => { setOffset(0); setQuery(e.target.value); }} />
        <Select className="w-full sm:w-auto" aria-label="Статус собственника" value={status} onChange={next => { setOffset(0); setStatus(next); }}>
          <SelectOption value="">Все статусы</SelectOption>
          {Object.entries(OWNER_STATUS_LABELS).map(([value, label]) => <SelectOption key={value} value={value}>{label}</SelectOption>)}
        </Select>
        <Select className="w-full sm:w-auto" aria-label="Тип активного объекта" value={kind} onChange={next => { setOffset(0); setKind(next); }}>
          <SelectOption value="">Все типы активных объектов</SelectOption>
          {OWNER_OBJECT_TYPES.map(type => <SelectOption key={type}>{type}</SelectOption>)}
        </Select>
      </div>
      {listError ? <p role="alert" className="text-sm text-red-600">{listError}</p> : (
        <TableFrame>
          <DataTable className="min-w-[610px] text-left">
            <thead><tr>
              <th scope="col" className="left-0 z-20">Собственник</th>
              <th scope="col">Телефон</th>
              <th scope="col">Брокер</th>
              <th scope="col">Статус</th>
            </tr></thead>
            <tbody>
              {list?.map(owner => <tr key={owner.id} onClick={() => openOwner(owner.id)} className="group cursor-pointer">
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
                <td className="text-gray-600">{owner.broker || "—"}</td>
                <td><span className={"inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-medium " + STATUS_STYLE[owner.status]}>
                  <span className="size-1.5 rounded-full bg-current" />{OWNER_STATUS_LABELS[owner.status]}
                </span></td>
              </tr>)}
              {!list?.length && <tr><td colSpan={4} className="px-4 py-8 text-center text-gray-500">{list ? "Собственники не найдены" : "Загрузка…"}</td></tr>}
            </tbody>
          </DataTable>
        </TableFrame>
      )}
      {(offset> 0 || list?.length === 50) && <div className="flex justify-end gap-2">
        <Button size="sm" variant="outline" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - 50))}>Назад</Button>
        <Button size="sm" variant="outline" disabled={list?.length !== 50} onClick={() => setOffset(offset + 50)}>Далее</Button>
      </div>}
      {view && (current?.data ? <OwnerCard key={current.data.owner.id} data={current.data} onClose={() => router.replace("/dashboard/owners", { scroll: false })}
        onEdit={() => setEditor(current.data!.owner)} onChanged={refresh} /> : (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <div className="rounded-xl bg-white p-5"><p>{current?.error || "Загрузка карточки…"}</p>
            <Button size="sm" variant="outline" className="mt-3" onClick={() => router.replace("/dashboard/owners", { scroll: false })}>Закрыть</Button>
          </div>
        </div>
      ))}
      {editor !== false && <OwnerEditor owner={editor} onClose={() => setEditor(false)} onSaved={id => {
        setEditor(false); refresh(); router.replace(ownerListLink("owners", id), { scroll: false });
      }} />}
    </main>
  );
}
