"use client";

import { Select, SelectOption } from "@/components/ui/select";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import ConfirmDialog from "@/components/ConfirmDialog";
import DealCatalogLookup from "@/components/DealCatalogLookup";
import { parseTaskContext, taskContextLabel } from "@/lib/task-context";

type Grant = { entity_table: string; entity_id: string };

export default function AccessGrantsPanel({ profiles }: { profiles: Array<{ id: number; name: string }> }) {
  const [profile, setProfile] = useState("");
  const [rows, setRows] = useState<Grant[]>([]);
  const [selected, setSelected] = useState<{ row: Grant; title: string }>();
  const [revoke, setRevoke] = useState<Grant | null>(null);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!profile) return;
    const ctrl = new AbortController();
    fetch("/api/access-grants?profile=" + profile, { signal: ctrl.signal }).then(async res => {
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Не удалось загрузить разрешения");
      if (!ctrl.signal.aborted) setRows(data);
    }).catch(e => { if (!ctrl.signal.aborted) setError(e.message); });
    return () => ctrl.abort();
  }, [profile, revision]);

  const save = async (row: Grant, remove = false) => {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/access-grants", { method: remove ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...row, profile_id: Number(profile) }) });
      if (!res.ok) throw new Error((await res.json()).error || "Не удалось сохранить разрешение");
      setRevision(value => value + 1);
      if (remove) setRevoke(null);
      else setSelected(undefined);
    } catch (e) { setError(e instanceof Error ? e.message : "Ошибка доступа"); }
    finally { setBusy(false); }
  };

  return (
    <section className="mb-5 space-y-3 rounded-xl border bg-white p-4">
      <h2 className="font-semibold">Доступ брокеров к чужим карточкам</h2>
      <label className="flex flex-wrap items-center gap-3 text-sm">Брокер
        <Select aria-label="Брокер" value={profile} disabled={busy} className="w-auto max-w-full" onChange={next => {
          setProfile(next); setRows([]); setSelected(undefined); setError("");
        }}>
          <SelectOption value="">Выберите брокера</SelectOption>
          {profiles.map(p => <SelectOption key={p.id} value={p.id}>{p.name}</SelectOption>)}
        </Select>
      </label>
      {profile && <>
        <DealCatalogLookup key={profile} grants onSelect={hit => {
          setSelected({ title: hit.title, row: { entity_table: hit.ref.table, entity_id: hit.ref.id } });
        }} />
        {selected && <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>{selected.title}</span>
          <Button size="sm" disabled={busy} onClick={() => void save(selected.row)}>Разрешить доступ</Button>
        </div>}
        <ul className="space-y-1">
          {rows.map(row => {
            const context = parseTaskContext(row.entity_table, row.entity_id);
            return <li key={row.entity_table + row.entity_id} className="flex items-center justify-between border-t pt-1 text-sm">
              <span>{context ? taskContextLabel(context) : "Задача"} №{row.entity_id}</span>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setRevoke(row)}>Отозвать</Button>
            </li>;
          })}
        </ul>
      </>}
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
      <ConfirmDialog open={!!revoke} title="Отозвать разрешение?"
        message="Брокер потеряет доступ, выданный этим разрешением." confirmLabel="Отозвать"
        onCancel={() => setRevoke(null)} onConfirm={() => revoke && save(revoke, true)} />
    </section>
  );
}
