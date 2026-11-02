"use client";

import { useEffect, useRef, useState } from "react";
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

// «Отправить клиенту»: CRM спрашивает «Выберите клиента» — после выбора объект
// появляется в карточке клиента в блоке «Предложенные объекты» и в его журнале
// (ТЗ п.15.12). `listing` — снимок карточки Krisha, чтобы объект остался в базе.
export default function SendToClientModal({ krishaId, listing, onClose, onDone }: {
  krishaId: number;
  listing: Record<string, unknown>;
  onClose: () => void;
  onDone: (clientName: string) => void;
}) {
  useEscapeKey(onClose);
  const [q, setQ] = useState("");
  const [options, setOptions] = useState<ClientOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingKey, setSavingKey] = useState("");
  const [error, setError] = useState("");
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setLoading(true);
      fetch("/api/client-objects/clients?q=" + encodeURIComponent(q.trim()), { signal: ctrl.signal })
        .then(r => r.json())
        .then(d => { if (Array.isArray(d)) { setOptions(d); setLoading(false); } })
        .catch(e => { if (!(e instanceof DOMException && e.name === "AbortError")) setLoading(false); });
    }, q ? 250 : 0);
    return () => clearTimeout(t);
  }, [q]);

  useEffect(() => () => abortRef.current?.abort(), []);

  const pick = async (c: ClientOption) => {
    const key = c.table + c.id;
    setSavingKey(key);
    setError("");
    try {
      const res = await fetch("/api/client-objects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ client_table: c.table, client_id: c.id, source: "krisha", krisha_id: krishaId, listing }),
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
    <div className="fixed inset-0 z-[70] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[80vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4 border-b">
          <div>
            <h2 className="text-lg font-semibold text-gray-900">Выберите клиента</h2>
            <p className="text-xs text-gray-500 mt-0.5">Объект Krisha №{krishaId} попадёт в его подборку</p>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600"><X className="w-5 h-5" /></button>
        </div>
        <div className="p-4 pb-2">
          <div className="relative">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <Input autoFocus value={q} onChange={e => setQ(e.target.value)} placeholder="Имя клиента" className="pl-9" />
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
