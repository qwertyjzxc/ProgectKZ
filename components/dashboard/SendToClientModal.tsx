"use client";

import { useEffect, useState } from "react";
import { Loader2, Search, X, CheckCircle2 } from "lucide-react";
import { Input } from "@/components/ui/input";
import { useEscapeKey } from "@/lib/use-escape";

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
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" onClick={() => { if (!savingKey) onClose(); }}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[80vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Выберите клиента</h2>
            <p className="text-xs text-gray-500 mt-0.5">
              {object.source === "krisha" ? "Объявление Krisha №" + object.krisha_id : object.title || "Внутренний объект"} попадёт в его подборку
            </p>
          </div>
          <button type="button" aria-label="Закрыть" disabled={!!savingKey} onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-4 pb-2">
          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input autoFocus value={q} onChange={e => { setQ(e.target.value); setLoading(true); }}
              disabled={!!savingKey} placeholder="Имя клиента" className="pl-9" />
          </div>
          {error && <p className="mt-2 text-sm text-red-600 bg-red-50 border border-red-100 rounded-lg px-3 py-2">{error}</p>}
        </div>
        <div className="overflow-y-auto px-2 pb-3">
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
                className="w-full flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-gray-50 text-left disabled:opacity-60"
              >
                <span className="w-9 h-9 rounded-full bg-blue-50 text-blue-700 text-sm font-semibold flex items-center justify-center shrink-0">
                  {(c.name || "?").trim().charAt(0).toUpperCase()}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-sm font-medium text-gray-900 truncate">{c.name}</span>
                  <span className="block text-xs text-gray-400 truncate">{[c.section, c.type, c.status, c.broker].filter(Boolean).join(" · ")}</span>
                </span>
                {savingKey === key ? <Loader2 className="w-4 h-4 animate-spin text-blue-600" /> : <CheckCircle2 className="w-4 h-4 text-gray-200" />}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
