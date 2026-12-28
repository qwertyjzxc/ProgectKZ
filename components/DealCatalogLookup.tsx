"use client";

import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import type { SearchHit } from "@/app/api/search/route";

export type DealCatalogHit = SearchHit & { ref: NonNullable<SearchHit["ref"]> };

export default function DealCatalogLookup({ owners = false, contexts = false, onSelect }: {
  owners?: boolean;
  contexts?: boolean;
  onSelect: (hit: DealCatalogHit) => void;
}) {
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ query: string; hits: DealCatalogHit[]; failed: boolean }>();
  const term = query.trim();

  useEffect(() => {
    if (term.length < 2) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: term, scope: contexts ? "contexts" : owners ? "owners" : "objects" });
        const res = await fetch("/api/search?" + params, { signal: controller.signal });
        if (!res.ok) throw new Error("Ошибка поиска");
        const hits: SearchHit[] = await res.json();
        if (!controller.signal.aborted) {
          setResult({ query: term, failed: res.headers.get("X-Search-Partial") === "1", hits: hits.filter((hit): hit is DealCatalogHit =>
            !!hit.ref && (contexts ? hit.ref.source !== "task" :
              owners ? hit.ref.source === "owner" : ["ours", "krisha"].includes(hit.ref.source)),
          ) });
        }
      } catch {
        if (!controller.signal.aborted) setResult({ query: term, hits: [], failed: true });
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [owners, contexts, term]);

  const current = result?.query === term && term.length >= 2 ? result : null;
  return (
    <div className="space-y-2">
      <Input value={query} onChange={e => { if (e.target.value.trim() !== term) setResult(undefined); setQuery(e.target.value); }} className="text-sm"
        aria-label={contexts ? "Поиск связанной карточки" : owners ? "Поиск собственника" : "Поиск объекта"}
        placeholder={contexts ? "Имя, адрес, номер договора или ID" : owners ? "ФИО или телефон" : "Адрес, название или ID объявления"} />
      {current?.hits.length ? (
        <>
        {current.failed && <p role="status" className="text-xs text-gray-500">Часть разделов недоступна</p>}
        <ul className="max-h-40 overflow-auto rounded-lg border">
          {current.hits.map(hit => (
            <li key={hit.href}>
              <button type="button" className="w-full px-3 py-2 text-left text-sm hover:bg-gray-50"
                onClick={() => { onSelect(hit); setResult(undefined); setQuery(""); }}>
                {contexts ? hit.kind + " · " : ""}{hit.title}
                {hit.subtitle && <span className="block text-xs text-gray-500">{hit.subtitle}</span>}
              </button>
            </li>
          ))}
        </ul>
        </>
      ) : current && <p className="text-xs text-gray-500">{current.failed ? "Не удалось выполнить поиск" : "Ничего не найдено"}</p>}
    </div>
  );
}
