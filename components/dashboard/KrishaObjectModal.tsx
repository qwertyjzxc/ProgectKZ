"use client";
import ContextTasks from "@/components/ContextTasks";
import type { ReactNode } from "react";

import { ExternalLink, ListTodo, Plus, X } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useEscapeKey } from "@/lib/use-escape";
import { krishaListingUrl } from "@/lib/krisha-links";
import { krishaCatalogueStatus } from "@/lib/krisha-catalogue";
import { formatMoney } from "@/lib/format";
import OwnerSummary from "@/components/dashboard/OwnerSummary";
import { propertyDisplayTitle } from "@/lib/property-title";

export interface KrishaObject {
  krisha_id: number;
  owner_id?: number | null;
  deal_type: string;
  prop_type: string;
  title: string;
  price: number;
  price_text: string;
  rooms: string;
  area: string;
  floor: string;
  address: string;
  description: string;
  image_url: string;
  krisha_url: string;
  district?: string;
  complex_name?: string;
  listing_updated?: string;
  published_at?: string | null;
  // только для объектов из базы
  is_active?: boolean | null;
  crm_deal_status?: "available" | "rented" | "sold";
  crm_owner_table?: string | null;
  crm_owner_id?: number | null;
  removed_at?: string | null;
  last_seen_at?: string | null;
}

export function krishaDealStatus(item: KrishaObject) {
  return item.crm_deal_status === "rented" ? "Сдано" : item.crm_deal_status === "sold" ? "Продано" : "";
}

// Дата в формате «24.10.2026» по Алматы; ISO и «12 окт.» из Krisha — как есть
export function formatRemovedDate(iso?: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "";
  return d.toLocaleDateString("ru-RU", { timeZone: "Asia/Almaty", day: "2-digit", month: "2-digit", year: "numeric" });
}

function prettyDate(v: string): string {
  if (!v) return "";
  if (/^\d{4}-\d{2}-\d{2}/.test(v)) return formatRemovedDate(v) || v;
  return v;
}

function Fact({ label, value }: { label: string; value?: string | null }) {
  if (!value) return null;
  return (
    <div>
      <p className="text-xs text-gray-500">{label}</p>
      <p className="text-sm font-medium text-gray-900">{value}</p>
    </div>
  );
}

export default function KrishaObjectModal({ item, onClose, onSendToClient, onCreateTask, overlayOpen = false, manage, actionError, linkedView = false }: {
  item: KrishaObject;
  onClose: () => void;
  onSendToClient: (listing: KrishaObject) => void;
  onCreateTask: (listing: KrishaObject) => void;
  overlayOpen?: boolean;
  linkedView?: boolean;
  manage?: ReactNode;
  actionError?: string;
}) {
  useEscapeKey(onClose, !overlayOpen);
  const status = krishaCatalogueStatus(item.is_active);
  const dealStatus = krishaDealStatus(item);
  const statusDate = formatRemovedDate(item.removed_at || item.last_seen_at);
  const price = item.price ? formatMoney(item.price) + (item.deal_type === "Аренда" ? "/мес" : "") : item.price_text;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-0 sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal={!overlayOpen} aria-labelledby="krisha-object-title"
        className={"flex h-dvh sm:max-h-[92dvh] w-full max-w-6xl flex-col sm:rounded-2xl border bg-card shadow-xl " + (linkedView ? "sm:h-[min(86dvh,44rem)]" : "sm:h-auto")} onClick={e => e.stopPropagation()}>
        <div className="flex shrink-0 items-start justify-between gap-3 px-4 sm:px-6 py-4 border-b">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              {item.prop_type && <Badge variant="secondary">{item.prop_type}</Badge>}
              {item.deal_type && <Badge variant="secondary">{item.deal_type}</Badge>}
              {dealStatus && <Badge variant="secondary">{dealStatus} в CRM</Badge>}
              <span className="text-xs text-gray-400">Krisha №{item.krisha_id}</span>
            </div>
            <h2 id="krisha-object-title" className="text-xl font-semibold tracking-tight text-foreground">{propertyDisplayTitle(item)}</h2>
          </div>
          <Button onClick={onClose} variant="ghost" size="icon" aria-label="Закрыть карточку"><X className="size-5" /></Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto bg-gray-50/50 p-3 sm:p-5 grid gap-4 lg:grid-cols-2 lg:items-start">
          {actionError && <p role="alert" className="rounded-lg bg-red-50 px-4 py-3 text-sm text-red-700">{actionError}</p>}
          {status === "inactive" && (
            <div className="rounded-xl border bg-muted/50 px-4 py-3 text-sm text-muted-foreground">
              В архиве CRM{statusDate && " с " + statusDate}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4 lg:col-span-2">
            <div>
              <p className="text-xs text-muted-foreground">Цена в базе</p>
              <p className="text-2xl font-semibold tracking-tight tabular-nums dark:text-price">{price || "Не указана"}</p>
            </div>
            <a href={krishaListingUrl(item.krisha_id)} target="_blank" rel="noreferrer"
              className={buttonVariants({ variant: "outline", className: "text-blue-600 hover:text-blue-700" })}>
              Открыть на Krisha.kz <ExternalLink className="size-4" />
            </a>
          </div>
          <section className="rounded-xl border bg-card p-4 space-y-3">
            <h3 className="font-semibold">Характеристики</h3>
            <div className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3">
            <Fact label="Адрес" value={item.address} />
            <Fact label="Район" value={item.district} />
            <Fact label="ЖК" value={item.complex_name} />
            <Fact label="Комнаты" value={item.rooms} />
            <Fact label="Площадь" value={item.area} />
            <Fact label="Этаж" value={item.floor} />
            <Fact label="Дата публикации" value={prettyDate(item.published_at || "")} />
            <Fact label="Обновлено в архиве" value={prettyDate(item.listing_updated || "")} />
            </div>
          </section>
          {item.crm_owner_table === "owners" && item.crm_owner_id && (
            <section className="rounded-xl border bg-card p-4"><OwnerSummary id={item.crm_owner_id} /></section>
          )}
          {item.description && <section className="rounded-xl border bg-card p-4 space-y-2"><h3 className="text-sm font-semibold">Описание</h3><p className="whitespace-pre-wrap text-sm">{item.description}</p></section>}
          <ContextTasks context={{ table: "objects", id: String(item.krisha_id) }}
            name={propertyDisplayTitle(item)} canAssign={false} />
        </div>

        <div className="shrink-0 flex flex-wrap items-center justify-end gap-2 sm:rounded-b-2xl border-t bg-card px-4 sm:px-6 py-3">
          {manage}
          <Button variant="outline" onClick={() => onCreateTask(item)}><ListTodo className="size-4" />Создать задачу</Button>
          {status === "saved" && !dealStatus &&
            <Button variant="blue" onClick={() => onSendToClient(item)}><Plus className="size-4" />В подборку</Button>}
        </div>
      </div>
    </div>
  );
}
