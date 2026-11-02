// Подборка объектов клиента (ТЗ п.15.12, п.16): типы и подсчёт статусов.
// Чистый модуль без серверных импортов — используется и в API, и в UI.

export type ClientObjectStatus = "picked" | "sent" | "viewed";

export interface ClientObjectItem {
  id: number;
  source: "krisha" | "ours";
  status: ClientObjectStatus;
  created_at: string;
  sent_at: string | null;
  viewed_at: string | null;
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
}

export interface ClientObjectCounts { picked: number; sent: number; viewed: number }

export const CLIENT_OBJECT_STATUS_LABELS: Record<ClientObjectStatus, string> = {
  picked: "Подобран",
  sent: "Отправлен",
  viewed: "Просмотрен",
};

// Подобрано — всего в подборке; Отправлено — отправленные (в т.ч. уже просмотренные);
// Просмотрено — просмотренные клиентом.
export function countStatuses(items: Array<{ status: string }>): ClientObjectCounts {
  return {
    picked: items.length,
    sent: items.filter(i => i.status === "sent" || i.status === "viewed").length,
    viewed: items.filter(i => i.status === "viewed").length,
  };
}

export function summaryLine(c: ClientObjectCounts): string {
  return `Подобрано: ${c.picked} · Отправлено: ${c.sent} · Просмотрено: ${c.viewed}`;
}
