import { dueDateLabel, dueTime, parseDueMs } from "./almaty";
import type { KrishaCatalogueStatus } from "./krisha-catalogue";

export type ClientObjectStatus = "picked" | "sent" | "viewing_scheduled" | "viewed" | "interested" | "rejected";
export type ClientObjectSource = "KRISHA_MARKET" | "KRISHA_OWN" | "INTERNAL";

export interface ClientObjectItem {
  id: number;
  source: "krisha" | "ours";
  object_source: ClientObjectSource;
  status: ClientObjectStatus;
  created_at: string;
  sent_at: string | null;
  viewed_at: string | null;
  viewing_at: string | null;
  viewing_result: string;
  client_comment: string;
  broker_comment: string;
  rejection_reason: string;
  favorite: boolean;
  viewing_task_id: number | null;
  broker_id: number | null;
  added_by: string;
  krisha_id: number | null;
  property_id: string | null;
  title: string;
  price: number;
  price_text: string;
  rooms: string;
  area: string;
  floor: string;
  address: string;
  district: string;
  complex_name: string;
  image_url: string;
  url: string;
  is_active: boolean;
  krisha_catalogue_status?: KrishaCatalogueStatus;
}

export interface ClientObjectCounts { picked: number; sent: number; viewed: number }

export const CLIENT_OBJECT_STATUS_LABELS: Record<ClientObjectStatus, string> = {
  picked: "Подобран",
  sent: "Отправлен",
  viewing_scheduled: "Просмотр назначен",
  viewed: "Просмотрен",
  interested: "Интересует",
  rejected: "Отказался",
};

export const CLIENT_OBJECT_SOURCE_LABELS: Record<ClientObjectSource, string> = {
  KRISHA_MARKET: "Krisha.kz",
  KRISHA_OWN: "Наше объявление на Krisha.kz",
  INTERNAL: "Наши объекты",
};

// Даты отражают состоявшиеся действия даже после перехода к интересу или отказу.
// Строки старого формата без даты учитываются по их прежнему статусу.
export function countStatuses(items: Array<{ status: string; sent_at?: string | null; viewed_at?: string | null }>): ClientObjectCounts {
  return {
    picked: items.length,
    sent: items.filter(i => i.sent_at === undefined ? i.status === "sent" || i.status === "viewed" : !!i.sent_at).length,
    viewed: items.filter(i => i.viewed_at === undefined ? i.status === "viewed" : !!i.viewed_at).length,
  };
}

export function summaryLine(c: ClientObjectCounts): string {
  return `Подобрано: ${c.picked} · Отправлено: ${c.sent} · Просмотрено: ${c.viewed}`;
}

// Строка для datetime-local и задач всегда выражена во времени Алматы.
export function viewingLocalValue(value: string | null): string {
  if (!value) return "";
  const timestamp = parseDueMs(value);
  if (timestamp === null || !Number.isFinite(timestamp)) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Almaty", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(timestamp);
  const fields = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${fields.year}-${fields.month}-${fields.day}T${fields.hour}:${fields.minute}`;
}

export function viewingDateLabel(value: string | null): string {
  const local = viewingLocalValue(value);
  return local ? `${dueDateLabel(local, true)}, ${dueTime(local)}` : "";
}
