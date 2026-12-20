"use client";

import { menuSurface } from "@/components/ui/popover";
import { useState, useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { Search, Loader2, User, UserRound, Handshake, Building2, ListTodo, Globe } from "lucide-react";
import { SEARCH_SCOPE } from "@/lib/search-scope";

interface Hit {
  kind: string;
  title: string;
  subtitle: string;
  href: string;
}

const KIND_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  "Клиент": User,
  "Собственник": UserRound,
  "Сделка": Handshake,
  "Krisha": Globe,
  "Объект": Building2,
  "Задача": ListTodo,
};

export default function GlobalSearch() {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Устаревший запрос отменяем: ответ на «ива» не должен перетереть ответ на «иван»
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("mousedown", onClick);
      if (timer.current) clearTimeout(timer.current);
      abortRef.current?.abort();
    };
  }, []);

  const run = (value: string) => {
    setQ(value);
    if (timer.current) clearTimeout(timer.current);
    abortRef.current?.abort();
    if (value.trim().length < 2) {
      setHits([]);
      // пустой запрос — показываем подсказку, что именно ищет поиск
      setOpen(true);
      setLoading(false);
      return;
    }
    setLoading(true);
    timer.current = setTimeout(async () => {
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      try {
        const res = await fetch("/api/search?q=" + encodeURIComponent(value.trim()), { signal: ctrl.signal });
        const json = await res.json();
        if (Array.isArray(json)) {
          setHits(json);
          setOpen(true);
        }
        setLoading(false);
      } catch (e) {
        // отменённый запрос — это не ошибка; остальное тихо: поиск не должен мешать
        if (!(e instanceof DOMException && e.name === "AbortError")) setLoading(false);
      }
    }, 200);
  };

  const go = (h: Hit) => {
    setOpen(false);
    setQ("");
    setHits([]);
    router.push(h.href);
  };

  return (
    <div ref={boxRef} className="relative min-w-0 flex-1 max-w-md">
      <div className="flex items-center gap-2 bg-gray-100 rounded-lg px-3 py-2 focus-within:ring-2 focus-within:ring-blue-500 focus-within:bg-white focus-within:border focus-within:border-blue-200">
        {loading ? <Loader2 className="w-4 h-4 text-gray-400 animate-spin shrink-0" /> : <Search className="w-4 h-4 text-gray-400 shrink-0" />}
        <input
          value={q}
          onChange={e => run(e.target.value)}
          onFocus={() => setOpen(true)}
          onKeyDown={e => { if (e.key === "Enter" && hits.length > 0) go(hits[0]); if (e.key === "Escape") setOpen(false); }}
          placeholder="Поиск по CRM…"
          aria-label="Поиск по CRM: клиент, телефон, собственник, адрес, ЖК, договор"
          title={"Ищет: " + SEARCH_SCOPE.join(", ")}
          className="w-full bg-transparent outline-none text-sm text-gray-800 placeholder:text-gray-400"
        />
      </div>
      {open && (
        <div className={menuSurface + " fixed left-2 right-2 top-16 z-40 max-h-96 p-1 sm:absolute sm:left-0 sm:right-0 sm:top-11"}>
          {q.trim().length < 2 ? (
            <div className="px-3 py-3">
              <p className="text-xs font-medium text-gray-500 mb-2">Поиск ищет по:</p>
              <div className="flex flex-wrap gap-1.5">
                {SEARCH_SCOPE.map(s => (
                  <span key={s} className="text-xs bg-gray-100 text-gray-600 rounded-full px-2.5 py-1">{s}</span>
                ))}
              </div>
              <p className="text-xs text-gray-400 mt-2">Введите минимум 2 символа</p>
            </div>
          ) : hits.length === 0 ? (
            loading ? <p className="px-3 py-6 text-center text-sm text-gray-400">Ищем…</p>
            : <p className="px-3 py-6 text-center text-sm text-gray-400">Ничего не найдено</p>
          ) : (
            hits.map((h, i) => {
              const Icon = KIND_ICONS[h.kind] || Search;
              return (
                <button
                  key={h.kind + i}
                  type="button"
                  onClick={() => go(h)}
                  className="w-full flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-gray-50 text-left"
                >
                  <span className="w-8 h-8 rounded-lg bg-blue-50 flex items-center justify-center shrink-0">
                    <Icon className="w-4 h-4 text-blue-600" />
                  </span>
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm font-medium text-gray-900 truncate">{h.title}</span>
                    {h.subtitle && <span className="block text-xs text-gray-400 truncate">{h.subtitle}</span>}
                  </span>
                  <span className="text-[11px] text-gray-400 shrink-0">{h.kind}</span>
                </button>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
