"use client";

import { useCallback, useEffect, useState } from "react";
import { propertyPhotoImageProps } from "@/lib/property-photos";
import { ExternalLink, Home, Loader2, Plus, Star, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import ConfirmDialog from "@/components/ConfirmDialog";
import { LinkedRecordLink } from "@/components/LinkedCardNavigation";
import { propertyListLink } from "@/lib/notify-links";
import ClientObjectEditor from "@/components/ClientObjectEditor";
import KrishaLinkForm from "@/components/dashboard/KrishaLinkForm";
import RecordPicker from "@/components/RecordPicker";
import PropertyWhatsAppButton from "@/components/PropertyWhatsAppButton";
import { DEAL_OBJECT_CATEGORIES } from "@/lib/deal-object-catalog";
import { useEscapeKey } from "@/lib/use-escape";
import { formatMoney } from "@/lib/format";
import { taskListLink } from "@/lib/notify-links";
import {
  CLIENT_OBJECT_SOURCE_LABELS, CLIENT_OBJECT_STATUS_LABELS, countStatuses, summaryLine, viewingDateLabel,
  type ClientObjectItem, type ClientObjectStatus,
} from "@/lib/client-objects";

const STATUS_STYLES: Record<ClientObjectStatus, string> = {
  picked: "bg-gray-100 text-gray-700",
  sent: "bg-indigo-100 text-indigo-800",
  viewing_scheduled: "bg-blue-100 text-blue-800",
  viewed: "bg-green-100 text-green-800",
  interested: "bg-emerald-100 text-emerald-800",
  rejected: "bg-red-100 text-red-800",
};

export default function ClientObjectsBlock({ clientTable, clientId, clientPhone, open, onOpenChange, onChanged, canAdd }: {
  canAdd: boolean;
  clientTable: string; clientId: number; clientPhone?: string | null; open: boolean; onOpenChange: (open: boolean) => void; onChanged?: () => void;
}) {
  const [items, setItems] = useState<ClientObjectItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const load = useCallback((signal?: AbortSignal) => {
    return fetch(`/api/client-objects?client_table=${clientTable}&client_id=${clientId}`, { signal })
      .then(async response => {
        const data = await response.json();
        if (data.migrationMissing) throw new Error("Выполните миграцию supabase-crm-upgrade.sql");
        if (!response.ok || !Array.isArray(data.items)) throw new Error(data.error || "Не удалось загрузить подборку");
        if (!signal?.aborted) { setItems(data.items); setLoadError(""); }
      })
      .catch(e => {
        if (!signal?.aborted) setLoadError(e instanceof Error ? e.message : "Не удалось загрузить подборку");
      })
      .finally(() => { if (!signal?.aborted) setLoading(false); });
  }, [clientTable, clientId]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const changed = async () => { await load(); onChanged?.(); };

  return (
    <div className="border border-gray-200 rounded-xl p-4">
      <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
        <Home className="w-3.5 h-3.5" />Предложенные объекты
      </p>
      {loading ? (
        <p className="text-sm text-gray-400 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" />Загрузка…</p>
      ) : loadError ? (
        <p role="alert" className="text-sm text-red-600">{loadError}</p>
      ) : (
        <>
          <p className="text-sm font-medium text-gray-900 tabular-nums">{summaryLine(countStatuses(items))}</p>
          <Button size="sm" variant="blue" className="mt-3" onClick={() => onOpenChange(true)}>
            {canAdd ? <><Plus className="size-4" /> Предложить объект</> : "Посмотреть подборку"}
          </Button>
        </>
      )}
      {open && <ClientObjectsModal canAdd={canAdd} items={items} loading={loading} loadError={loadError}
        clientTable={clientTable} clientId={clientId} clientPhone={clientPhone}
        onClose={() => onOpenChange(false)} onChanged={changed} />}
    </div>
  );
}

function ClientObjectsModal({ items, loading, loadError, clientTable, clientId, clientPhone, onClose, onChanged, canAdd }: {
  canAdd: boolean;
  items: ClientObjectItem[]; loading: boolean; loadError: string; onClose: () => void; onChanged: () => Promise<void>;
  clientTable: string; clientId: number; clientPhone?: string | null;
}) {
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [removeTarget, setRemoveTarget] = useState<ClientObjectItem | null>(null);
  const [editor, setEditor] = useState<{ id: number; status: ClientObjectStatus } | null>(null);
  const [addSource, setAddSource] = useState<"ours" | "krisha">("ours");
  const [adding, setAdding] = useState(false);
  const close = () => {
    if (busyId !== null || adding) return;
    if (editor) setEditor(null);
    else onClose();
  };
  useEscapeKey(close, !removeTarget);

  const add = async (object: { source: "ours"; property_id: string } | { source: "krisha"; krisha_url: string; preview?: Record<string, string> } | { source: "krisha"; krisha_id: number }) => {
    const response = await fetch("/api/client-objects", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_table: clientTable, client_id: clientId, ...object }),
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || "Не удалось добавить объект");
    await onChanged();
  };
  const [showPicker, setShowPicker] = useState(false);

  const save = async (it: ClientObjectItem, patch: Record<string, unknown>, closeEditor = false) => {
    if (busyId !== null) return;
    setBusyId(it.id);
    setError("");
    try {
      const res = await fetch("/api/client-objects/" + it.id, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(patch),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Не удалось сменить статус");
      await onChanged();
      if (closeEditor) setEditor(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async () => {
    if (!removeTarget || busyId !== null) return;
    const it = removeTarget;
    setRemoveTarget(null);
    setBusyId(it.id);
    setError("");
    try {
      const res = await fetch("/api/client-objects/" + it.id, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Не удалось убрать объект");
      await onChanged();
      if (editor?.id === it.id) setEditor(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-0 sm:p-4" onClick={close}>
      <div role="dialog" aria-modal="true" aria-label="Предложенные объекты" className={"flex max-h-[100dvh] sm:max-h-[92dvh] w-full flex-col border bg-card sm:rounded-2xl shadow-xl " + (items.length || showPicker ? "max-w-5xl" : "max-w-2xl")} onClick={e => e.stopPropagation()}>
        <div className="flex shrink-0 items-center justify-between gap-3 px-4 sm:px-6 py-4 border-b">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-gray-900">Предложенные объекты</h2>
            <p className="text-xs text-gray-500 mt-0.5 tabular-nums">{summaryLine(countStatuses(items))}</p>
          </div>
          <button type="button" aria-label="Закрыть" onClick={close} disabled={busyId !== null} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto bg-gray-50/50 p-3 sm:p-5 space-y-3">
          {canAdd && <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 rounded-xl border bg-card p-3">
            <Button variant={showPicker && addSource === "ours" ? "blue" : "outline"} aria-pressed={showPicker && addSource === "ours"} disabled={adding || busyId !== null}
              onClick={() => { setShowPicker(true); setAddSource("ours"); setError(""); }}>Из каталога объектов</Button>
            <Button variant={showPicker && addSource === "krisha" ? "blue" : "outline"} aria-pressed={showPicker && addSource === "krisha"} disabled={adding || busyId !== null}
              onClick={() => { setShowPicker(true); setAddSource("krisha"); setError(""); }}>По ссылке с Крыши</Button>
          </div>}
          {canAdd && showPicker && (addSource === "krisha" ? <KrishaLinkForm buttonLabel="Добавить в подборку"
            disabled={busyId !== null} onAdd={(url, preview) => add({ source: "krisha", krisha_url: url, preview })} /> : (
            <RecordPicker endpoint={"/api/client-objects?" + new URLSearchParams({
              client_table: clientTable, client_id: String(clientId), section: "object-options", category: clientTable === "clients_arenda" ? "arenda" : "pokupka",
            })} categories={DEAL_OBJECT_CATEGORIES} categoryLabel="Источник объекта"
              busy={adding} blocked={new Set(items.map(item => item.source === "ours" ? "properties:" + item.property_id : "objects:" + item.krisha_id))} blockedLabel="Уже в подборке" confirmLabel="Добавить в подборку" onCancel={() => setShowPicker(false)}
              onConfirm={async record => {
                setAdding(true);
                setError("");
                try {
                  await add(record.table === "objects" ? { source: "krisha", krisha_id: Number(record.id) } : { source: "ours", property_id: record.id });
                  setShowPicker(false);
                } catch (error) {
                  setError(error instanceof Error ? error.message : "Не удалось добавить объект");
                } finally {
                  setAdding(false);
                }
              }} />
          ))}
          {error && !editor && <p role="alert" className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</p>}
          {loadError ? <p role="alert" className="text-sm text-red-600">{loadError}</p> : loading ? (
            <p className="text-sm text-gray-500">Загрузка…</p>
          ) : items.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-2">
              Пока нет предложенных объектов.
            </p>
          ) : items.map(it => (
            <div key={it.id} className={"relative grid min-w-0 grid-cols-1 sm:grid-cols-[112px_minmax(0,1fr)] gap-3 border bg-card rounded-xl p-3 sm:p-4 transition-colors " + (it.url ? "cursor-pointer hover:border-blue-200" : "")}>
              <div className="aspect-[16/10] w-full rounded-lg bg-muted overflow-hidden shrink-0">
                {it.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={propertyPhotoImageProps(it.image_url, "thumb").src} alt={it.title} className="w-full h-full object-cover" loading="lazy" />
                ) : <div className="w-full h-full flex items-center justify-center text-gray-300"><Home className="w-6 h-6" /></div>}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  {it.url ? <LinkedRecordLink href={it.source === "krisha" ? "/dashboard/krisha?object=" + it.krisha_id : propertyListLink(it.property_id)} className="text-sm font-semibold text-blue-700 break-words hover:underline after:absolute after:inset-0 after:z-[1] after:rounded-xl focus-visible:after:ring-2 focus-visible:after:ring-blue-500" aria-label={"Открыть объект: " + it.title}>{it.address || it.complex_name || it.title}</LinkedRecordLink> : <p className="text-sm font-semibold break-words">{it.address || it.complex_name || it.title}</p>}
                  <span className={"text-xs font-medium rounded-md px-2 py-1 shrink-0 " + STATUS_STYLES[it.status]}>{CLIENT_OBJECT_STATUS_LABELS[it.status]}</span>
                </div>
                <p className="mt-1 text-lg font-semibold tracking-tight tabular-nums text-gray-900 dark:text-price">{it.price ? formatMoney(it.price) : it.price_text}</p>
                <p className="text-xs text-gray-500">{CLIENT_OBJECT_SOURCE_LABELS[it.object_source]}</p>
                <p className="text-xs text-gray-500 break-words">{[it.rooms, it.area, it.floor && it.floor + " эт.", it.district, it.address && it.complex_name].filter(Boolean).join(" · ")}</p>
                {it.krisha_catalogue_status === "inactive" && <p className="mt-0.5 text-xs text-muted-foreground">В архиве CRM</p>}
                {it.source === "ours" && !it.is_active && <p className="mt-0.5 text-xs text-red-600">{it.url ? "Объект неактивен" : "Карточка объекта недоступна"}</p>}
                <dl className="space-y-1 pt-2 text-xs text-gray-600">
                  {it.sent_at && <div><dt className="inline font-medium">Отправлен</dt> · <dd className="inline">{viewingDateLabel(it.sent_at)}</dd></div>}
                  {it.viewing_at && <div><dt className="inline font-medium">Просмотр</dt> · <dd className="inline">{viewingDateLabel(it.viewing_at)}</dd></div>}
                  {([
                    ["Результат", it.viewing_result], ["Комментарий клиента", it.client_comment],
                    ["Комментарий брокера", it.broker_comment], ["Причина отказа", it.rejection_reason],
                  ]).filter(([, value]) => value).map(([label, value]) => (
                    <div key={label} className="break-words"><dt className="inline font-medium">{label}</dt> · <dd className="inline whitespace-pre-wrap">{value}</dd></div>
                  ))}
                </dl>
                <div className="flex flex-wrap items-center gap-2 mt-3 border-t pt-3 [&>button]:relative [&>button]:z-10 [&>a]:relative [&>a]:z-10">
                  {it.source === "ours" && it.is_active && it.property_id && (
                    <PropertyWhatsAppButton propertyId={it.property_id} title={it.title} price={it.price} phone={clientPhone ?? null} />
                  )}
                  {it.source === "krisha" && it.is_active && it.krisha_id != null && (
                    <PropertyWhatsAppButton krishaId={it.krisha_id} title={it.title} price={it.price} phone={clientPhone ?? null} />
                  )}
                  {it.status === "picked" && <Button size="sm" variant="outline" disabled={busyId !== null} onClick={() => void save(it, { status: "sent" })}>Отметить отправленным</Button>}
                  <Button size="sm" variant="outline" disabled={busyId !== null} onClick={() => {
                    setError("");
                    setEditor({ id: it.id, status: it.status === "viewing_scheduled" ? "viewed" : "viewing_scheduled" });
                  }}>{it.status === "viewing_scheduled" ? "Завершить просмотр" : "Назначить просмотр"}</Button>
                  <button type="button" disabled={busyId !== null} onClick={() => { setError(""); setEditor({ id: it.id, status: it.status }); }}
                    className="text-xs text-blue-600 hover:underline">Изменить</button>
                  {it.viewing_task_id && <LinkedRecordLink href={taskListLink(it.viewing_task_id)} className="text-xs text-blue-600 hover:underline">Задача на просмотр</LinkedRecordLink>}
                  {it.url && <LinkedRecordLink href={it.source === "krisha" ? "/dashboard/krisha?object=" + it.krisha_id : it.url} className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1">Открыть объект</LinkedRecordLink>}
                  {it.source === "krisha" && it.url && <a href={it.url} target="_blank" rel="noreferrer" className="text-xs text-gray-500 hover:underline inline-flex items-center gap-1">Krisha.kz<ExternalLink className="size-3" /></a>}
                  <button type="button" disabled={busyId !== null} onClick={() => void save(it, { favorite: !it.favorite })}
                    aria-pressed={it.favorite} aria-label={it.favorite ? "Убрать из избранного" : "В избранное"}
                    className="text-amber-600"><Star className={it.favorite ? "w-4 h-4 fill-amber-400" : "w-4 h-4"} /></button>
                  <button type="button" disabled={busyId !== null} onClick={() => setRemoveTarget(it)}
                    className="ml-auto text-gray-400 hover:text-red-600" aria-label="Убрать из подборки"><Trash2 className="w-4 h-4" /></button>
                </div>
                {editor?.id === it.id && (
                  <div className="relative z-10 cursor-auto">
                    <ClientObjectEditor key={it.id + ":" + editor.status} item={it} initialStatus={editor.status}
                      busy={busyId !== null} error={error} onSave={patch => void save(it, patch, true)}
                      onCancel={() => { setError(""); setEditor(null); }} />
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>
      <ConfirmDialog
        open={!!removeTarget}
        title="Убрать объект из подборки?"
        message="Объект исчезнет из списка предложенных этому клиенту. Сам объект в базе останется."
        confirmLabel="Убрать"
        onConfirm={remove}
        onCancel={() => setRemoveTarget(null)}
      />
    </div>
  );
}
