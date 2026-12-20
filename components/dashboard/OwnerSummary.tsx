"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, UserRound } from "lucide-react";
import { formatPhone } from "@/components/PhoneInput";
import { LinkedRecordLink } from "@/components/LinkedCardNavigation";
import { ownerListLink } from "@/lib/notify-links";
import type { CrmOwner } from "@/lib/crm-owners";

export default function OwnerSummary({ id }: { id: number }) {
  const [owner, setOwner] = useState<CrmOwner>();
  const [error, setError] = useState("");
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/owners/${id}?section=profile`, { signal: ctrl.signal }).then(async res => {
      if (!res.ok) throw new Error("Карточка собственника недоступна");
      const data = await res.json();
      if (!ctrl.signal.aborted) { setOwner(data.owner); setError(""); }
    }).catch(() => { if (!ctrl.signal.aborted) setError("Не удалось загрузить собственника"); });
    return () => ctrl.abort();
  }, [id, revision]);
  return <div className="space-y-2">
    <p className="text-xs font-medium text-gray-500">Собственник</p>
    {owner ? <LinkedRecordLink href={ownerListLink("owners", id)} onClosed={() => setRevision(value => value + 1)} className="flex w-full items-center gap-3 rounded-lg border p-3 text-left transition-colors hover:bg-gray-50">
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-blue-50 text-blue-700"><UserRound className="size-4" /></span>
      <span className="min-w-0 flex-1"><span className="block break-words text-sm font-semibold">{owner.name}</span>{owner.phone && <span className="text-xs text-gray-500">{formatPhone(owner.phone)}</span>}</span>
      <ArrowUpRight className="size-4 shrink-0 text-gray-500" />
    </LinkedRecordLink> : <p className="text-sm text-gray-500">{error || "Загрузка собственника…"}</p>}
  </div>;
}
