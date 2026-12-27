"use client";

import { useEffect, useState } from "react";
import { Loader2, Search, X, Plus } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useEscapeKey } from "@/lib/use-escape";
import { parseKrishaListingLink } from "@/lib/krisha-links";
import { propertyDisplayTitle } from "@/lib/property-title";

interface ClientOption {
  id: number;
  table: string;
  section: string;
  name: string;
  type: string;
  status: string;
  broker: string;
}

export default function SendToClientModal({ object, onClose, onDone }: {
  object: { source: "krisha"; krisha_id: number; listing: Record<string, unknown> }
    | { source: "krisha"; krisha_url: string; preview?: Record<string, string> }
    | { source: "ours"; property_id: string; title: string };
  onClose: () => void;
  onDone: (clientName: string) => void;
}) {
  const [q, setQ] = useState("");
  const [options, setOptions] = useState<ClientOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState("");
  useEscapeKey(() => { if (!savingKey) onClose(); });
  const [error, setError] = useState("");
  const krishaTitle = object.source === "krisha" && "listing" in object ? propertyDisplayTitle({ ...object.listing, krisha_id: object.krisha_id }) : null;
  const objectLabel = object.source === "ours"
    ? object.title || "Внутренний объект"
    : typeof krishaTitle === "string" && krishaTitle.trim()
      ? krishaTitle
      : "Объявление Krisha №" + ("krisha_id" in object ? object.krisha_id : parseKrishaListingLink(object.krisha_url)?.id ?? "");

  useEffect(() => {
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      setLoading(true);
      setError("");
      fetch("/api/client-objects/clients?q=" + encodeURIComponent(q.trim()), { signal: ctrl.signal })
        .then(async r => {
          if (!r.ok) throw new Error("Не удалось загрузить клиентов");
          const clients = await r.json();
          if (!Array.isArray(clients)) throw new Error("Некорректный список клиентов");
          if (!ctrl.signal.aborted) { setOptions(clients); setLoading(false); }
        })
        .catch(() => {
          if (!ctrl.signal.aborted) { setOptions([]); setError("Не удалось загрузить клиентов"); setLoading(false); }
        });
    }, q ? 250 : 0);
    return () => { clearTimeout(t); ctrl.abort(); };
  }, [q]);

  const pick = async (c: ClientOption) => {
    const key = c.table + c.id;
    setSavingKey(key);
    setError("");
    try {
      const res = await fetch("/api/client-objects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_table: c.table, client_id: c.id, ...object }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Не удалось добавить объект");
      onDone(c.name);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка");
      setSavingKey("");
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-0 sm:p-4" onClick={() => { if (!savingKey) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="choose-client-title"
        className="flex h-dvh sm:h-auto sm:max-h-[90dvh] w-full max-w-lg flex-col sm:rounded-2xl border bg-card shadow-xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b px-5 py-4">
          <div className="min-w-0">
            <h2 id="choose-client-title" className="text-lg font-semibold text-foreground">Добавить в подборку клиента</h2>
            <p className="mt-1 break-words text-sm text-muted-foreground">{objectLabel}</p>
          </div>
          <Button type="button" variant="ghost" size="icon" aria-label="Закрыть" disabled={!!savingKey} onClick={onClose}><X className="size-5" /></Button>
        </div>
        <div className="p-4 pb-2">
          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input autoFocus value={q} onChange={e => { setQ(e.target.value); setLoading(true); }}
              disabled={!!savingKey} placeholder="Имя клиента" aria-label="Поиск клиента" className="h-9 pl-9" />
          </div>
          {error && <p className="mt-2 text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</p>}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3 space-y-2">
          {loading ? (
            <p className="text-sm text-gray-400 text-center py-8 flex items-center justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" />Загрузка…</p>
          ) : options.length === 0 ? (
            <p className="text-sm text-gray-400 text-center py-8">Клиенты не найдены</p>
          ) : options.map(c => {
            const key = c.table + c.id;
            return (
              <button
                key={key}
                type="button"
                disabled={!!savingKey}
                onClick={() => pick(c)}
                className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-blue-50 focus-visible:bg-blue-50 disabled:opacity-60"
              >
                <span className="w-9 h-9 rounded-full bg-blue-50 text-blue-700 text-sm font-semibold flex items-center justify-center shrink-0">
                  {(c.name || "?").trim().charAt(0).toUpperCase()}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-gray-900 truncate">{c.name}</span>
                  <span className="block text-xs text-gray-400 truncate">{[c.section, c.type, c.status, c.broker].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-blue-600">
                  {savingKey === key ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
                  <span className="hidden sm:inline">{savingKey === key ? "Добавляем…" : "Добавить"}</span>
                  <span className="sr-only sm:hidden">Добавить</span>
                </span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
