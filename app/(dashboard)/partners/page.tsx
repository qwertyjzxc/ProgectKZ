"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DataTable, TableFrame } from "@/components/ui/data-table";
import { TableWhatsApp } from "@/components/ui/table-people";
import { formatPhone } from "@/components/PhoneInput";
import PartnerEditor from "@/components/PartnerEditor";
import type { Partner } from "@/lib/partners";

export default function PartnersPage() {
  const [editor, setEditor] = useState<Partner | "new" | null>(null);
  const [search, setSearch] = useState("");
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const key = JSON.stringify([search, offset, revision]);
  const [result, setResult] = useState<{ key: string; rows: Partner[]; more: boolean; error?: string }>();
  const page = result?.key === key ? result : null;
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const params = new URLSearchParams({ q: search, offset: String(offset) });
        const response = await fetch("/api/partners?" + params, { signal: controller.signal });
        const data = await response.json();
        if (controller.signal.aborted) return;
        if (!response.ok) throw new Error(data.error);
        setResult({ ...data, key });
      } catch (e) {
        if (!controller.signal.aborted) setResult({ key, rows: [], more: false,
          error: e instanceof Error && !(e instanceof TypeError) ? e.message : "Не удалось загрузить партнёров" });
      }
    }, search ? 250 : 0);
    return () => { controller.abort(); clearTimeout(timer); };
  }, [key, search, offset]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">Партнёры</h1>
        <Button variant="blue" onClick={() => setEditor("new")}>Добавить партнёра</Button>
      </div>
      <Input aria-label="Поиск партнёров" placeholder="Имя, телефон, город, тип или источник" className="max-w-md bg-card" value={search}
        onChange={e => { setOffset(0); setSearch(e.target.value); }} />
      {page?.error ? <div role="alert" className="text-sm text-red-600">{page.error}
        <Button variant="link" onClick={() => setRevision(v => v + 1)}>Повторить</Button>
      </div> : <TableFrame>
        <DataTable className="min-w-[875px] table-fixed [&_thead_th]:normal-case [&_thead_th]:tracking-normal">
          <thead><tr>
            <th className="w-[24%]">Имя / Компания</th><th>Тип партнёра</th><th>Источник</th><th>Город</th>
            <th className="w-[22%]">Условия сотрудничества</th><th>Заметки</th>
          </tr></thead>
          <tbody>
            {page?.rows.map(row => (
              <tr key={row.id} className="cursor-pointer" onClick={() => setEditor(row)}>
                <td><div className="flex items-center justify-between gap-2">
                  <button type="button" className="min-w-0 text-left hover:text-primary" onClick={() => setEditor(row)}>
                    <span className="block break-words font-medium">{row.name}</span>
                    <span className="text-xs tabular-nums text-muted-foreground">{formatPhone(row.phone)}</span>
                  </button>
                  <div onClick={e => e.stopPropagation()}><TableWhatsApp phone={row.phone} /></div>
                </div></td>
                {(["partner_type", "source", "city", "terms", "notes"] as const).map(field =>
                  <td key={field}><span className="line-clamp-2 break-words" title={row[field]}>{row[field] || "—"}</span></td>)}
              </tr>
            ))}
            {!page?.rows.length && <tr><td colSpan={6} className="text-center text-muted-foreground">{page ? search ? "Партнёры не найдены" : "Партнёров пока нет" : "Загрузка…"}</td></tr>}
          </tbody>
        </DataTable>
      </TableFrame>}
      {(offset > 0 || page?.more) && <div className="flex items-center justify-end gap-2">
        <Button variant="outline" disabled={!offset} onClick={() => setOffset(offset - 50)}>Назад</Button>
        <span className="text-sm">Страница {1 + offset / 50}</span>
        <Button variant="outline" disabled={!page?.more} onClick={() => setOffset(offset + 50)}>Далее</Button>
      </div>}
      {editor && <PartnerEditor partner={editor === "new" ? undefined : editor} onClose={() => setEditor(null)}
        onSaved={() => {
          if (editor === "new") { setSearch(""); setOffset(0); }
          setEditor(null);
          setRevision(v => v + 1);
        }} />}
    </div>
  );
}
