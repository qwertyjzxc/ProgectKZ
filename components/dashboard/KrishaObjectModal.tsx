"use client";
import ContextTasks from "@/components/ContextTasks";

import { useEffect, useState } from "react";
import { Building2, ExternalLink, ListTodo, Loader2, Send, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { useEscapeKey } from "@/lib/use-escape";
import { formatMoney } from "@/lib/format";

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
  is_active?: boolean;
  removed_at?: string | null;
  last_seen_at?: string | null;
}

interface Details {
  description: string;
  photos: string[];
  published: string;
  updated: string;
  attrs: Record<string, string>;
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

// Состояние сбрасывается через key={krisha_id} у родителя, а не внутри эффекта.
// Preview-карточка объекта (ТЗ п.15.11): сначала основная информация, затем объявление,
// источник, и только потом отдельные кнопки CRM — «Отправить клиенту» и «Создать задачу».
export default function KrishaObjectModal({ item, onClose, onSendToClient, onCreateTask }: {
  item: KrishaObject;
  onClose: () => void;
  onSendToClient: (listing: KrishaObject) => void;
  onCreateTask: (listing: KrishaObject) => void;
}) {
  useEscapeKey(onClose);
  const [details, setDetails] = useState<Details | null>(null);
  const [detailsState, setDetailsState] = useState<"loading" | "ok" | "error">("loading");
  const [photoIdx, setPhotoIdx] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/krisha/item?id=" + item.krisha_id, {
      method: item.published_at ? "GET" : "POST", signal: controller.signal,
    })
      .then(r => r.json().then(d => ({ ok: r.ok, d })))
      .then(({ ok, d }) => {
        if (controller.signal.aborted) return;
        if (ok) { setDetails(d); setDetailsState("ok"); } else setDetailsState("error");
      })
      .catch(() => { if (!controller.signal.aborted) setDetailsState("error"); });
    return () => controller.abort();
  }, [item.krisha_id]);

  const removed = item.is_active === false;
  const removedDate = formatRemovedDate(item.removed_at || item.last_seen_at);
  const photos = details && details.photos.length > 0 ? details.photos : item.image_url ? [item.image_url] : [];
  const description = details?.description || item.description;
  const attrs = details?.attrs || {};
  const price = item.price ? formatMoney(item.price) + (item.deal_type === "Аренда" ? "/мес" : "") : item.price_text;
  const listing = details?.published ? { ...item, published_at: details.published } : item;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="bg-white rounded-2xl shadow-xl w-full max-w-3xl max-h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 px-5 py-4 border-b">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 mb-1">
              <Badge className="bg-blue-600 text-white">{item.prop_type}</Badge>
              {item.deal_type && <Badge variant="secondary">{item.deal_type}</Badge>}
              <span className="text-xs text-gray-400">Krisha №{item.krisha_id}</span>
            </div>
            <h2 className="text-lg font-semibold text-gray-900">{item.title || "Объект"}</h2>
          </div>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-600 shrink-0"><X className="w-5 h-5" /></button>
        </div>

        <div className="overflow-y-auto p-5 space-y-5">
          <ContextTasks context={{ table: "objects", id: String(item.krisha_id) }}
            name={item.title || "Объект Krisha №" + item.krisha_id} canAssign={false} />
          {removed && (
            <div className="bg-red-50 border border-red-200 text-red-700 rounded-xl px-4 py-3 text-sm">
              {removedDate ? "Объект снят " + removedDate : "Объект снят с публикации"}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <div className="aspect-[4/3] bg-gray-100 rounded-xl overflow-hidden">
                {photos[photoIdx] ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={photos[photoIdx]} alt={item.title} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-gray-300"><Building2 className="w-12 h-12" /></div>
                )}
              </div>
              {photos.length > 1 && (
                <div className="mt-2 flex gap-1.5 overflow-x-auto pb-1">
                  {photos.map((p, i) => (
                    <button key={p} type="button" onClick={() => setPhotoIdx(i)}
                      className={"w-14 h-11 rounded-md overflow-hidden shrink-0 border-2 " + (i === photoIdx ? "border-blue-600" : "border-transparent opacity-70 hover:opacity-100")}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={p} alt="" className="w-full h-full object-cover" loading="lazy" />
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <p className="text-2xl font-bold text-blue-600">{price || "Цена не указана"}</p>
              <div className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3">
                <Fact label="Комнаты" value={item.rooms} />
                <Fact label="Площадь" value={item.area} />
                <Fact label="Этаж" value={item.floor} />
                <Fact label="Состояние" value={attrs["Состояние"]} />
                <Fact label="Год постройки" value={attrs["Год постройки"]} />
                <Fact label="Тип дома" value={attrs["Тип дома"]} />
                <Fact label="ЖК" value={item.complex_name} />
                <Fact label="Район" value={item.district} />
              </div>
              <div className="mt-3"><Fact label="Адрес" value={item.address} /></div>
            </div>
          </div>

          <div>
            <h3 className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider mb-2">Объявление</h3>
            {detailsState === "loading" && !item.description ? (
              <p className="text-sm text-gray-400 flex items-center gap-2"><Loader2 className="w-3.5 h-3.5 animate-spin" />Загружаем описание…</p>
            ) : description ? (
              <p className="text-sm text-gray-800 whitespace-pre-wrap">{description}</p>
            ) : (
              <p className="text-sm text-gray-400">Описание не найдено</p>
            )}
            <div className="mt-3 grid grid-cols-2 gap-4">
              <Fact label="Дата публикации" value={prettyDate(listing.published_at || "")} />
              <Fact label="Дата последнего обновления" value={prettyDate(details?.updated || item.listing_updated || "")} />
            </div>
            {detailsState === "error" && (
              <p className="mt-2 text-xs text-amber-700 bg-amber-50 rounded-lg px-3 py-2">
                Не удалось загрузить подробности с Krisha.kz (объявление снято или сайт не ответил) — показана краткая карточка.
              </p>
            )}
          </div>

          <div className="flex items-center justify-between gap-3 border-t pt-4">
            <div>
              <p className="text-xs text-gray-500">Источник</p>
              <p className="text-sm font-medium text-gray-900">Krisha.kz</p>
            </div>
            <a href={item.krisha_url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 text-sm text-blue-600 hover:underline">
              Открыть оригинальное объявление <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 px-5 py-4 border-t bg-gray-50/60 rounded-b-2xl">
          <Button variant="outline" onClick={() => onCreateTask(listing)}><ListTodo className="w-4 h-4 mr-1.5" />Создать задачу</Button>
          <Button onClick={() => onSendToClient(listing)}><Send className="w-4 h-4 mr-1.5" />Добавить клиенту</Button>
        </div>
      </div>
    </div>
  );
}
