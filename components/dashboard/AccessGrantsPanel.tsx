"use client";

import { useEffect, useState } from "react";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectOption } from "@/components/ui/select";
import ConfirmDialog from "@/components/ConfirmDialog";
import RecordPicker from "@/components/RecordPicker";
import { GRANT_RECORD_TYPES, recordOptionKey, type RecordOption } from "@/lib/crm-record-picker";

type Grant = { entity_table: string; entity_id: string; record?: RecordOption | null };

export default function AccessGrantsPanel({ profiles }: { profiles: Array<{ id: number; name: string }> }) {
  const [profile, setProfile] = useState("");
  const [result, setResult] = useState<{ key: string; rows: Grant[]; error?: string }>();
  const [choosing, setChoosing] = useState(false);
  const [revoke, setRevoke] = useState<Grant | null>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const requestKey = profile + ":" + revision;
  const current = result?.key === requestKey ? result : undefined;
  const rows = current?.rows ?? [];
  const blocked = new Set(rows.map(row => recordOptionKey({ table: row.entity_table, id: row.entity_id })));
  const broker = profiles.find(item => String(item.id) === profile);

  useEffect(() => {
    if (!profile) return;
    const ctrl = new AbortController();
    fetch("/api/access-grants?profile=" + profile, { signal: ctrl.signal }).then(async res => {
      const data = await res.json();
      if (!res.ok || !Array.isArray(data)) throw new Error(data.error || "Не удалось загрузить разрешения");
      if (!ctrl.signal.aborted) setResult({ key: requestKey, rows: data });
    }).catch(cause => {
      if (!ctrl.signal.aborted) setResult({ key: requestKey, rows: [], error: cause instanceof Error ? cause.message : "Не удалось загрузить разрешения" });
    });
    return () => ctrl.abort();
  }, [profile, requestKey]);

  async function save(row: Grant, remove = false) {
    if (busy || !broker) return;
    setBusy(true);
    setError("");
    setNotice("");
    setRevoke(null);
    try {
      const res = await fetch("/api/access-grants", {
        method: remove ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ entity_table: row.entity_table, entity_id: row.entity_id, profile_id: broker.id }),
      });
      if (!res.ok) throw new Error((await res.json()).error || "Не удалось сохранить разрешение");
      setRevision(value => value + 1);
      if (!remove) setChoosing(false);
      setNotice(remove ? "Разрешение отозвано" : "Доступ к карточке выдан");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось сохранить разрешение");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mb-5 space-y-4 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0 space-y-2">
          <h2 className="font-semibold">Доступ брокеров к карточкам</h2>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">Брокер</span>
            <Select aria-label="Брокер" value={profile} disabled={busy} className="w-auto min-w-48 max-w-full" onChange={next => {
              setProfile(next); setChoosing(false); setError(""); setNotice("");
            }}>
              <SelectOption value="">Выберите брокера</SelectOption>
              {profiles.map(person => <SelectOption key={person.id} value={person.id}>{person.name}</SelectOption>)}
            </Select>
          </div>
        </div>
        {broker && !choosing && <Button variant="blue" disabled={busy} onClick={() => {
          setChoosing(true); setError(""); setNotice("");
        }}><Plus className="size-4" />Выбрать карточку</Button>}
      </div>
      {broker && choosing && <RecordPicker key={profile} endpoint="/api/access-grants" categories={GRANT_RECORD_TYPES}
        categoryLabel="Тип карточки" confirmLabel="Выдать доступ" busy={busy} blocked={blocked}
        onCancel={() => { setChoosing(false); setError(""); }}
        onConfirm={record => void save({ entity_table: record.table, entity_id: record.id, record })} />}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      {notice && <p role="status" className="text-sm text-green-700">{notice}</p>}
      {broker && <div className="space-y-2 border-t pt-3">
        <h3 className="text-sm font-medium">Выданный доступ</h3>
        {!current ? <p role="status" className="text-sm text-muted-foreground">Загружаем разрешения…</p>
          : current.error ? <div className="flex flex-wrap items-center gap-2">
            <p role="alert" className="text-sm text-red-600">{current.error}</p>
            <Button variant="outline" size="sm" onClick={() => setRevision(value => value + 1)}>Повторить</Button>
          </div>
          : !rows.length ? <p className="text-sm text-muted-foreground">Разрешений пока нет</p>
          : <ul className="divide-y rounded-lg border">
            {rows.map(row => {
              const category = GRANT_RECORD_TYPES.find(item => item.value === row.entity_table)?.label;
              return <li key={row.entity_table + ":" + row.entity_id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <div className="min-w-0 break-words">
                  <p className="font-medium">{row.record?.title || (row.record === null ? "Карточка недоступна" : "Карточка №" + row.entity_id)}</p>
                  <p className="text-xs text-muted-foreground">{[category, row.record?.detail].filter(Boolean).join(" · ")}</p>
                </div>
                <Button size="sm" variant="outline" disabled={busy} onClick={() => setRevoke(row)}>Отозвать</Button>
              </li>;
            })}
          </ul>}
      </div>}
      <ConfirmDialog open={!!revoke} title="Отозвать разрешение?"
        message={revoke?.record?.title ? "Доступ к карточке «" + revoke.record.title + "» будет отозван." : "Разрешение на эту карточку будет отозвано."}
        confirmLabel="Отозвать" onCancel={() => setRevoke(null)} onConfirm={() => revoke && void save(revoke, true)} />
    </section>
  );
}
