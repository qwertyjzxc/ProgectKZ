// Общие типы и константы сделок.
// Вынесены из deals/page, чтобы модалки жили в отдельных
// чанках (next/dynamic) и не раздували бандл страницы.

import type { CommissionSplit } from "@/lib/deal-split";

export interface Deal {
  id: number;
  name: string;
  client: string;
  amount: number;
  stage: string;
  date: string;
  type: string;
  category: string;
  area?: string;
  area_unit?: string;
  address?: string;
  jk?: string;
  contract?: string;
  contract_kind?: string;
  phone?: string;
  district?: string;
  rooms?: string;
  furniture?: string;
  rental_period?: string;
  rental_start_date?: string | null;
  rental_end_date?: string | null;
  rental_released_at?: string | null;
  who_lives?: string;
  people_count?: number;
  notes?: string;
  completed?: string;
  broker?: string;
  broker_id?: number | null;
  layout?: string;
  renter_type?: string;
  payment?: string;
  commission?: number;
  expenses?: number | null;
  commission_split?: CommissionSplit | null;
  owner_name?: string;
  owner_table?: string;
  owner_id?: number;
  client_table?: string;
  client_id?: number;
  object_source?: "INTERNAL" | "KRISHA_MARKET" | "KRISHA_OWN" | "MANUAL" | null;
  object_ref?: string | null;
  snapshot?: { client_type?: string };
  plot_type?: string;
  purpose?: string;
  communications?: string;
  access?: string;
  plot_shape?: string;
  relief?: string;
  documents?: string;
  restrictions?: string;
  finishing?: string;
  premise_type?: string;
  dealType?: string;
  completion_date?: string;
  created_at: string;
}

export type DealFormValues = Partial<Deal> & {
  contractAuto?: boolean;
  dealType?: string;
  client?: string;
  premise_type?: string;
};

export const DEAL_TABLE_MAP: Record<string, string> = { kvartiry: "deals_kvartiry", pomescheniya: "deals_pomescheniya", zemlya: "deals_zemlya" };

// Канон категорий сделок: аренда и покупка.
// "prodaja" — legacy-алиас (раньше приходил из клиентов продажи),
// нормализуется в "pokupka" на границах (API, ссылки, фильтры).
export const DEAL_CATEGORIES = ["arenda", "pokupka"] as const;
export type DealCategory = (typeof DEAL_CATEGORIES)[number];

export function normalizeDealCategory(c: unknown): DealCategory {
  const s = String(c || "");
  if (s === "pokupka" || s === "prodaja") return "pokupka";
  return "arenda";
}

// Единицы площади: сотки — только участки на продаже (земля + покупка).
// Квартиры, помещения и дома (земля + аренда) — всегда м².
// Принимает и ключи (zemlya), и подписи типов ("Земля", "Участок").
export function defaultAreaUnit(dealType?: unknown, category?: unknown): string {
  const t = String(dealType || "");
  const isLand = t === "zemlya" || t === "Земля" || t === "Участок";
  if (isLand && normalizeDealCategory(category) === "pokupka") return "сот";
  return "м²";
}

export const DEAL_STATUSES = [
  "В процессе", "Отказ",
  "Заморожено", "Подписание договора", "Оплата",
  "VIP Клиент", "Перспективный", "Думает", "Проблемный",
  "Новый собственник", "Оценка объекта", "Заключение договора", "Упаковка + Маркетинг", "Сделка",
];

export const CLOSED_DEAL_STATUSES = ["Сделка", "Завершено"] as const;

export function isClosedDeal(status?: string | null) {
  return CLOSED_DEAL_STATUSES.some(value => value === status);
}

export const completedColors: Record<string, string> = {
  "В процессе": "bg-yellow-100 text-yellow-800",
  "Завершено": "bg-green-100 text-green-800",
  "Отказ": "bg-red-100 text-red-800",
  "Заморожено": "bg-blue-100 text-blue-800",
  "Подписание договора": "bg-indigo-100 text-indigo-800",
  "Оплата": "bg-cyan-100 text-cyan-800",
  "VIP Клиент": "bg-amber-100 text-amber-800",
  "Перспективный": "bg-emerald-100 text-emerald-800",
  "Думает": "bg-orange-100 text-orange-800",
  "Проблемный": "bg-rose-100 text-rose-800",
  "Новый собственник": "bg-violet-100 text-violet-800",
  "Оценка объекта": "bg-sky-100 text-sky-800",
  "Заключение договора": "bg-indigo-100 text-indigo-800",
  "Упаковка + Маркетинг": "bg-teal-100 text-teal-800",
  "Сделка": "bg-green-100 text-green-800",
};
