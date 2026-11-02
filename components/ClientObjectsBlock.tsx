"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink, Home, Loader2, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useEscapeKey } from "@/lib/use-escape";
import { formatMoney } from "@/lib/format";
import {
  CLIENT_OBJECT_STATUS_LABELS, summaryLine,
  type ClientObjectCounts, type ClientObjectItem, type ClientObjectStatus,
} from "@/lib/client-objects";

const STATUS_STYLES: Record<ClientObjectStatus, string> = {
  picked: "bg-gray-100 text-gray-700",
  sent: "bg-indigo-100 text-indigo-800",
  viewed: "bg-green-100 text-green-800",
};

// Блок «Предложенные объекты» в карточке клиента (ТЗ п.16): не отдельный модуль,
// а связь «Клиенты ↔ Объекты». Объекты попадают сюда из Krisha («Отправить клиенту»).
export default function ClientObjectsBlock({ clientTable, clientId, onChanged }: { clientTable: string; clientId: number; onChanged?: () => void }) {
  const [items, setItems] = useState<ClientObjectItem[]>([]);
  const [counts, setCounts] = useState<ClientObjectCounts>({ picked: 0, sent: 0, viewed: 0 });
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);

  const load = useCallback(() => {
    fetch(`/api/client-objects?client_table=${clientTable}&client_id=${clientId}`)
      .then(r => r.json())
      .then(d => {
        if (Array.isArray(d.items)) { setItems(d.items); setCounts(d.counts); }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, [clientTable, clientId]);

  useEffect(() => { load(); }, [load]);

  const changed = () => { load(); onChanged?.(); };

  return (
    <div className="border border-gray-200 rounded-xl p-4">
      <p className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
        <Home className="w-3.5 h-3.5" />Предложенные объекты
      </p>
      {loading ? (
        <p className="text-sm text-gray-400 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" />Загрузка…</p>
      ) : (
        <>
          <p className="text-sm font-medium text-gray-900 tabular-nums">{summaryLine(counts)}</p>
          <button
            type="button"
            onClick={() => setOpen(true)}
            className="mt-2 text-sm text-blue-600 hover:underline"
          >
            Открыть объекты клиента
          </button>
        </>
      )}
      {open && <ClientObjectsModal items={items} onClose={() => setOpen(false)} onChanged={changed} />}
    </div>
  );
}

function ClientObjectsModal({ items, onClose, onChanged }: { items: ClientObjectItem[]; onClose: () => void; onChanged: () => void }) {
  useEscapeKey(onClose);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [removeTarget, setRemoveTarget] = useState<ClientObjectItem | null>(null);

  const setStatus = async (it: ClientObjectItem, status: ClientObjectStatus) => {
    setBusyId(it.id);
    setError("");
    try {
      const res = await fetch("/api/client-objects/" + it.id, {
        method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Не удалось сменить статус");
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setBusyId(null);
    }
  };

  const remove = async () => {
    if (!removeTarget) return;
    const it = removeTarget;
    setRemoveTarget(null);
    setBusyId(it.id);
    setError("");
    try {
      const res = await fetch("/api/client-objects/" + it.id, { method: "DELETE" });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Не удалось убрать объект");
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-2xl max-h-[85vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Предложенные объекты</h2>
            <p className="text-xs text-gray-500 mt-0.5 tabular-nums">{summaryLine({
              picked: items.length,
              sent: items.filter(i => i.status !== "picked").length,
              viewed: items.filter(i => i.status === "viewed").length,
            })}</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>
        <div className="overflow-y-auto p-4 space-y-3">
          {error && <p className="text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</p>}
          {items.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-8">
              Пока нет объектов. Откройте объект в разделе Krisha.kz и нажмите «Отправить клиенту».
            </p>
          ) : items.map(it => (
            <div key={it.id} className="flex gap-3 border border-gray-200 rounded-xl p-3">
              <div className="w-24 h-20 rounded-lg bg-gray-100 overflow-hidden shrink-0">
                {it.image_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={it.image_url} alt={it.title} className="w-full h-full object-cover" loading="lazy" />
                ) : <div className="w-full h-full flex items-center justify-center text-gray-300"><Home className="w-6 h-6" /></div>}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-sm font-semibold text-gray-900 line-clamp-1">{it.title}</p>
                  <span className={"text-[11px] font-medium rounded-full px-2 py-0.5 shrink-0 " + STATUS_STYLES[it.status]}>{CLIENT_OBJECT_STATUS_LABELS[it.status]}</span>
                </div>
                <p className="text-sm font-bold text-blue-600">{it.price ? formatMoney(it.price) : it.price_text}</p>
                <p className="text-xs text-gray-500 line-clamp-1">{[it.rooms, it.area, it.floor && it.floor + " эт.", it.complex_name, it.address].filter(Boolean).join(" · ")}</p>
                {!it.is_active && <p className="text-xs text-red-600 mt-0.5">Снято с публикации</p>}
                <div className="flex flex-wrap items-center gap-2 mt-2">
                  {it.status === "picked" && <Button size="sm" variant="outline" disabled={busyId === it.id} onClick={() => setStatus(it, "sent")}>Отметить отправленным</Button>}
                  {it.status === "sent" && <Button size="sm" variant="outline" disabled={busyId === it.id} onClick={() => setStatus(it, "viewed")}>Отметить просмотренным</Button>}
                  {it.status !== "picked" && <button disabled={busyId === it.id} onClick={() => setStatus(it, "picked")} className="text-xs text-gray-400 hover:text-gray-600">Сбросить</button>}
                  <a href={it.url} target={it.source === "krisha" ? "_blank" : undefined} rel="noreferrer" className="text-xs text-blue-600 hover:underline inline-flex items-center gap-1">
                    {it.source === "krisha" ? "Открыть на Krisha" : "Открыть объект"}<ExternalLink className="w-3 h-3" />
                  </a>
                  <button disabled={busyId === it.id} onClick={() => setRemoveTarget(it)} className="ml-auto text-gray-400 hover:text-red-600" title="Убрать из подборки"><Trash2 className="w-4 h-4" /></button>
                </div>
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
