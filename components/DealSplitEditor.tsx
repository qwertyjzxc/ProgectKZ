"use client";

import type { Deal } from "@/lib/deal-types";
import { useState, type Dispatch, type SetStateAction } from "react";
import { Plus, Trash2 } from "lucide-react";
import { formatMoney } from "@/lib/format";
import { Select, SelectOption } from "@/components/ui/select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useProfile, profileName } from "@/lib/profile-context";
import { PARTICIPANT_ROLES, computeSplit, parseSplit, cleanParticipants, validateParticipants, type ParticipantKind } from "@/lib/deal-split";

export interface PartRow { profile_id?: number; kind: ParticipantKind; name: string; role: string; percent: string }
const pctOf = (v: string) => /^\d+(?:[.,]\d+)?$/.test(v) ? Number(v.replace(",", ".")) : 0;

export default function DealSplitEditor({ parts, setParts, commissions, joint, toggleJoint }: {
  parts: PartRow[];
  setParts: Dispatch<SetStateAction<PartRow[]>>;
  commissions: number[];
  joint: boolean;
  toggleJoint: (on: boolean) => void;
}) {
  const { allProfiles } = useProfile();
  const brokers = allProfiles.filter(p => p.is_active && profileName(p));
  const brokerOptions = brokers.map(p => {
    const name = profileName(p);
    const duplicate = brokers.some(other => other.id !== p.id && profileName(other) === name);
    return <SelectOption key={p.id} value={p.id}>{duplicate ? name + " · " + p.username : name}</SelectOption>;
  });
  const totalPercent = Math.round(parts.reduce((a, r) => a + pctOf(r.percent), 0) * 100) / 100;
  const companyPercent = Math.max(0, Math.round((100 - totalPercent) * 100) / 100);
  const previews = joint ? commissions.map(commission => computeSplit(commission,
    parts.map(row => ({ ...row, percent: pctOf(row.percent) })))) : [];
  const companyAmount = previews.reduce((sum, split) => sum + split.company_amount, 0);

  const updatePart = (i: number, patch: Partial<PartRow>) => setParts(prev => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
  return (
    <section className="rounded-xl border bg-card p-4 space-y-3">
      <label className="flex items-center gap-2 text-sm font-medium text-gray-800 cursor-pointer">
        <input type="checkbox" checked={joint} onChange={e => toggleJoint(e.target.checked)} className="w-4 h-4" />
        Совместная сделка
      </label>
      {joint && (
        <div className="space-y-3">
          <p className="text-xs text-gray-500">Укажите долю каждого участника от комиссии агентства. Остаток получит компания.</p>
          {parts.map((r, i) => {
            const amt = previews.reduce((sum, split) => sum + split.participants[i].amount, 0);
            return (
              <div key={i} className="rounded-lg border bg-gray-50 p-3 space-y-2">
                <div className="flex flex-wrap gap-2 items-center">
                  <Select value={r.kind} onChange={next => updatePart(i, { kind: next as ParticipantKind, name: "", profile_id: undefined })} className="w-32 shrink-0">
                    <SelectOption value="employee">Сотрудник</SelectOption>
                    <SelectOption value="external">Внешний</SelectOption>
                  </Select>
                  <div className="flex-1 min-w-32">
                    {r.kind === "employee" ? (
                      <Select aria-label={"Сотрудник " + (i + 1)} value={r.profile_id ?? ""} onChange={value => {
                        const profile = brokers.find(p => p.id === Number(value));
                        updatePart(i, { profile_id: profile?.id, name: profileName(profile) });
                      }}>
                        <SelectOption value="">Выберите сотрудника</SelectOption>
                        {brokerOptions}
                      </Select>
                    ) : (
                      <Input value={r.name} onChange={e => updatePart(i, { name: e.target.value })} placeholder="Имя партнёра" className="text-sm" />
                    )}
                  </div>
                  <Button type="button" variant="ghost" size="icon" disabled={parts.length <= 2} onClick={() => setParts(prev => prev.filter((_, idx) => idx !== i))} aria-label="Удалить участника">
                    <Trash2 className="w-4 h-4 text-gray-400" />
                  </Button>
                </div>
                <div className="flex flex-wrap gap-2 items-center">
                  <Select value={r.role} onChange={next => updatePart(i, { role: next })} className="flex-1 min-w-32">
                    {PARTICIPANT_ROLES.map(o => <SelectOption key={o}>{o}</SelectOption>)}
                  </Select>
                  <div className="flex items-center gap-1 shrink-0">
                    <Input aria-label={"Доля участника " + (i + 1) + ", %"} value={r.percent} onChange={e => /^\d{0,3}([.,]\d{0,2})?$/.test(e.target.value) && updatePart(i, { percent: e.target.value })} inputMode="decimal" placeholder="0" className="text-sm w-20 text-right" />
                    <span className="text-sm text-gray-500">%</span>
                  </div>
                  <span className="text-sm font-medium text-gray-800 w-28 text-right tabular-nums shrink-0">{totalPercent <= 100 && pctOf(r.percent) > 0 ? formatMoney(amt) : "—"}</span>
                </div>
              </div>
            );
          })}
          <Button type="button" variant="outline" size="sm" onClick={() => setParts(prev => [...prev, { kind: "employee", name: "", role: "Брокер", percent: "" }])} className="gap-1">
            <Plus className="w-4 h-4" />Добавить участника
          </Button>
          <div className={"flex items-center justify-between rounded-lg px-3 py-2 text-sm " + (totalPercent > 100 ? "bg-red-50 text-red-700" : "bg-blue-50 text-blue-800")}>
            <span>Компания: <b>{totalPercent > 100 ? "—" : companyPercent + " %"}</b></span>
            <b className="tabular-nums">{totalPercent > 100 ? "сумма больше 100%" : formatMoney(companyAmount)}</b>
          </div>
        </div>
      )}
    </section>
  );
}

export function useExistingDealSplit(
  deal: Pick<Deal, "id" | "broker" | "broker_id" | "commission_split">,
  dealType: string, broker: string, commission: string, saving: boolean, setSaveError: (message: string) => void,
) {
  const { allProfiles } = useProfile();
  const [original] = useState(() => parseSplit(deal.commission_split));
  const [joint, setJoint] = useState(!!original);
  const [parts, setParts] = useState<PartRow[]>(() => original?.participants.map(row => ({
    ...row, percent: String(row.percent),
  })) ?? []);
  const [loadingParts, setLoadingParts] = useState(false);
  const [partsChanged, setPartsChanged] = useState(false);

  async function toggleJoint(enabled: boolean) {
    setSaveError("");
    if (!enabled || parts.length) {
      setJoint(enabled);
      return;
    }
    setLoadingParts(true);
    try {
      let ids: number[] = [];
      if (!deal.broker_id && deal.broker) {
        const res = await fetch("/api/deals/" + deal.id + "?type=" + encodeURIComponent(dealType), { cache: "no-store" });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Не удалось загрузить участников");
        ids = data;
      }
      const staff = allProfiles.filter(p => p.is_active);
      const matches = staff.filter(p => profileName(p) === broker.trim());
      const first = broker === deal.broker && deal.broker_id ? deal.broker_id
        : matches.length === 1 ? matches[0].id : undefined;
      const selected = ids.length ? ids : [first, undefined];
      setParts(selected.map(profile_id => ({
        kind: "employee", profile_id, name: profileName(staff.find(p => p.id === profile_id)),
        role: "Брокер", percent: "",
      })));
      setJoint(true);
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : "Не удалось загрузить участников");
    } finally {
      setLoadingParts(false);
    }
  }

  const rows = cleanParticipants(parts);
  const editSplit = joint && (!original || partsChanged);
  const error = editSplit ? validateParticipants(rows, parts) : null;
  const patch = editSplit ? { commission_split: computeSplit(Number(commission), rows) }
    : original && !joint ? { commission_split: null } : {};
  const field = (
    <fieldset className="min-w-0 col-span-full" disabled={loadingParts || saving}>
      <DealSplitEditor joint={joint} toggleJoint={toggleJoint} parts={parts}
        setParts={next => { setPartsChanged(true); setParts(next); }} commissions={[Number(commission)]} />
      {loadingParts && <p className="mt-1 text-xs text-gray-500">Загружаем участников…</p>}
      {original && !joint && <p className="mt-1 text-xs text-amber-700">При сохранении распределение комиссии будет удалено.</p>}
    </fieldset>
  );
  return { field, patch, error, loading: loadingParts };
}
