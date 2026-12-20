"use client";

import { useState } from "react";
import dynamic from "next/dynamic";
import { Button } from "@/components/ui/button";
import { Loader2, X } from "lucide-react";
import { useLinkedRecord } from "@/lib/use-linked-record";
import { useEscapeKey } from "@/lib/use-escape";
import { normalizeDealCategory, DEAL_TABLE_MAP, type Deal } from "@/lib/deal-types";
import type { Client } from "@/lib/client-types";
import type { CrmOwner } from "@/lib/crm-owners";
import type { LinkedCardRef } from "@/lib/linked-card";
import type { Property } from "@/components/dashboard/OurObjectsTab";
import type { KrishaObject } from "@/components/dashboard/KrishaObjectModal";
import { todayRuAlmaty, toISODate } from "@/lib/format";
import { parseTaskContext } from "@/lib/task-context";
import { propertyDisplayTitle } from "@/lib/property-title";
import { useProfile } from "@/lib/profile-context";

const TaskModal = dynamic(() => import("@/components/dashboard/TaskModal"), { ssr: false });
const ClientCard = dynamic(() => import("@/components/ClientViewModal"), { ssr: false });
const DealCard = dynamic(() => import("@/components/DealViewModal"), { ssr: false });
const PropertyCard = dynamic(() => import("@/components/dashboard/OurObjectsTab").then(module => module.PropertyPreview), { ssr: false, loading: () => <ObjectLoadingFrame kind="property" /> });
const KrishaCard = dynamic(() => import("@/components/dashboard/KrishaObjectModal"), { ssr: false, loading: () => <ObjectLoadingFrame kind="krisha" /> });
const OwnerCard = dynamic(() => import("@/components/dashboard/OwnersWorkspace").then(module => module.OwnerCard), { ssr: false });
const OwnerEditor = dynamic(() => import("@/components/dashboard/OwnersWorkspace").then(module => module.OwnerEditor), { ssr: false });
const AssignTask = dynamic(() => import("@/components/AssignTaskModal"), { ssr: false });
const SendToClient = dynamic(() => import("@/components/dashboard/SendToClientModal"), { ssr: false });

function WaitingCard({ error, onClose }: { error?: string; onClose: () => void }) {
  useEscapeKey(onClose);
  return <div className="fixed inset-0 flex items-center justify-center bg-black/40 p-4" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-label="Связанная карточка" className="w-full max-w-sm rounded-xl border bg-card shadow-xl">
      <header className="flex items-center justify-between border-b px-4 py-3"><h2 className="font-semibold">Связанная карточка</h2><Button variant="ghost" size="icon" aria-label="Закрыть" onClick={onClose}><X className="size-4" /></Button></header>
      <p role={error ? "alert" : "status"} className="flex items-center gap-2 p-5 text-sm text-gray-600">{!error && <Loader2 className="size-4 animate-spin" />}{error || "Загрузка…"}</p>
    </section>
  </div>;
}

function ObjectLoadingFrame({ kind, error, onClose }: { kind: "property" | "krisha"; error?: string; onClose?: () => void }) {
  const property = kind === "property";
  useEscapeKey(() => onClose?.(), !!onClose);
  return <div className={"fixed inset-0 flex items-center justify-center p-0 sm:p-4 " + (property ? "bg-black/50" : "bg-black/40")}
    onMouseDown={event => { if (event.target === event.currentTarget) onClose?.(); }}>
    <section role="dialog" aria-modal="true" aria-label="Карточка объекта" className={"flex h-dvh w-full flex-col overflow-hidden border bg-card sm:rounded-2xl shadow-xl sm:max-h-[92dvh] " + (property ? "max-w-5xl sm:h-[min(86dvh,48rem)]" : "max-w-3xl sm:h-[min(86dvh,44rem)]")}>
      <header className="flex shrink-0 items-center justify-between border-b px-4 py-4 sm:px-6">
        <h2 className="text-xl font-semibold">Карточка объекта</h2>
        {onClose && <Button variant="ghost" size="icon" aria-label="Закрыть карточку" onClick={onClose}><X className="size-5" /></Button>}
      </header>
      <div className="min-h-0 flex-1 overflow-hidden bg-gray-50/50 p-3 sm:p-5">
        {error ? <p role="alert" className="rounded-xl border bg-card p-5 text-sm text-red-700">{error}</p> : <div role="status" aria-label="Загрузка объекта" className={"grid gap-4 " + (property ? "lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]" : "")}>
          <div className={"grid place-items-center rounded-xl border bg-muted text-gray-500 " + (property ? "aspect-[4/3]" : "h-32")}><Loader2 className="size-5 animate-spin" /></div>
          <div className="space-y-3"><div className="h-44 rounded-xl border bg-card p-4"><div className="h-4 w-36 rounded bg-gray-100" /><div className="mt-4 grid grid-cols-2 gap-3">{Array.from({ length: 6 }, (_, index) => <div key={index} className="h-6 rounded bg-gray-100" />)}</div></div><div className="h-24 rounded-xl border bg-card" /></div>
        </div>}
      </div>
    </section>
  </div>;
}

function ClientLayer({ id, category, onClose }: { id: string; category: "arenda" | "prodaja"; onClose: () => void }) {
  const { record, error } = useLinkedRecord<Client>(`/api/clients/${category}/${id}`, undefined);
  const [assign, setAssign] = useState(false);
  const role = useProfile().currentProfile?.role;
  if (!record) return <WaitingCard error={error} onClose={onClose} />;
  return <><ClientCard client={record} category={category} isAdmin={role === "admin"} onClose={onClose} onAssign={() => setAssign(true)} />
    {assign && <AssignTask clientName={record.name || ""} clientId={record.id} clientTable={"clients_" + category} onClose={() => setAssign(false)} />}</>;
}

function DealLayer({ id, dealType, onClose }: { id: string; dealType: string; onClose: () => void }) {
  const { record, error } = useLinkedRecord<Deal>(`/api/deals?type=${dealType}&id=${id}`, undefined);
  const [assign, setAssign] = useState(false);
  if (!record) return <WaitingCard error={error} onClose={onClose} />;
  const context = parseTaskContext(DEAL_TABLE_MAP[dealType], record.id);
  return <><DealCard deal={record} dealType={dealType} category={normalizeDealCategory(record.category)} rentalDay={toISODate(todayRuAlmaty())} onClose={onClose} onAssign={() => setAssign(true)} />
    {assign && context && <AssignTask context={context} clientName={record.name || ""} onClose={() => setAssign(false)} />}</>;
}

function PropertyLayer({ id, onClose }: { id: string; onClose: () => void }) {
  const { record, error } = useLinkedRecord<Property>(`/api/properties?id=${id}`, undefined);
  const [adding, setAdding] = useState(false);
  const [notice, setNotice] = useState("");
  useEscapeKey(onClose, !!record && !adding);
  if (!record) return <ObjectLoadingFrame kind="property" error={error} onClose={onClose} />;
  const title = propertyDisplayTitle(record);
  return <><PropertyCard linkedView p={record} onClose={onClose} onAdd={() => setAdding(true)} notice={notice} releaseError="" releaseBusy={false} />
    {adding && <SendToClient object={{ source: "ours", property_id: id, title }} onClose={() => setAdding(false)} onDone={name => { setNotice("Добавлено в подборку клиента «" + name + "»"); setAdding(false); }} />}</>;
}

function KrishaLayer({ id, onClose }: { id: string; onClose: () => void }) {
  const { record, error } = useLinkedRecord<{ item: KrishaObject | null }>(`/api/objects?krisha_id=${id}`, undefined);
  const [assign, setAssign] = useState(false);
  const [adding, setAdding] = useState(false);
  useEscapeKey(onClose, !!record?.item && !adding && !assign);
  if (!record?.item) return <ObjectLoadingFrame kind="krisha" error={error || (record ? "Объявление недоступно" : undefined)} onClose={onClose} />;
  const item = record.item;
  return <><KrishaCard linkedView item={item} onClose={onClose} overlayOpen={adding || assign} onCreateTask={() => setAssign(true)} onSendToClient={() => setAdding(true)} />
    {assign && <AssignTask clientName={propertyDisplayTitle(item)} context={{ table: "objects", id }} krishaListing={item} onClose={() => setAssign(false)} />}
    {adding && <SendToClient object={{ source: "krisha", krisha_id: item.krisha_id, listing: { ...item } }} onClose={() => setAdding(false)} onDone={() => setAdding(false)} />}</>;
}

function OwnerLayer({ id, legacyCategory, onClose }: { id: string; legacyCategory?: string; onClose: () => void }) {
  const url = `/api/owners/${id}?section=profile` + (legacyCategory ? "&category=" + legacyCategory : "");
  const { record, error } = useLinkedRecord<{ owner: CrmOwner }>(url, undefined);
  const [updated, setUpdated] = useState<CrmOwner>();
  const [editing, setEditing] = useState(false);
  const [revision, setRevision] = useState(0);
  const owner = updated ?? record?.owner;
  if (!owner) return <WaitingCard error={error || (record ? "Собственник недоступен" : undefined)} onClose={onClose} />;
  const refresh = () => {
    setRevision(current => current + 1);
    fetch(url).then(res => res.ok ? res.json() : null).then(data => { if (data?.owner) setUpdated(data.owner); }).catch(() => {});
  };
  return <><OwnerCard owner={owner} revision={revision} editing={editing} onClose={onClose} onEdit={() => setEditing(true)} onChanged={refresh} />
    {editing && <OwnerEditor owner={owner} onClose={() => setEditing(false)} onSaved={value => { setUpdated(value); setEditing(false); refresh(); }} />}</>;
}

export default function LinkedCardContent({ record, onClose }: { record: LinkedCardRef; onClose: () => void }) {
  switch (record.kind) {
    case "task": return <TaskModal taskId={Number(record.id)} onClose={onClose} />;
    case "client": return <ClientLayer id={record.id} category={record.category} onClose={onClose} />;
    case "deal": return <DealLayer id={record.id} dealType={record.dealType} onClose={onClose} />;
    case "property": return <PropertyLayer id={record.id} onClose={onClose} />;
    case "krisha": return <KrishaLayer id={record.id} onClose={onClose} />;
    case "owner": return <OwnerLayer id={record.id} legacyCategory={record.legacyCategory} onClose={onClose} />;
  }
}
