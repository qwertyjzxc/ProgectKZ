// Общие типы и константы карточки клиента.
// Вынесены из ClientCategoryContent, чтобы View/Form-модалки жили
// в отдельных чанках (next/dynamic) и не раздували бандл страницы.

export interface Client {
  id: number;
  crm_version?: number;
  date: string;
  name: string;
  rooms: string;
  district: string;
  amount: number;
  amount_min?: number | null;
  furniture: string;
  rental_period: string;
  phone: string;
  phone_masked?: boolean;
  city?: string;
  who_lives: string;
  people_count: number;
  notes: string;
  completed: string;
  broker: string;
  broker_id?: number | null;
  type: string;
  area: string;
  area_min?: number | null;
  area_max?: number | null;
  address: string;
  jk: string;
  contract: string;
  source?: string;
  contract_comment?: string;
  archived_at?: string | null;
  move_in_date?: string;
  pets?: string;
  pet_details?: string;
  payment_method?: string;
  contract_status?: string;
  contract_date?: string;
  contract_valid_until?: string;
  contract_file?: string;
  area_unit?: string;
  plot_type?: string;
  purpose?: string;
  communications?: string;
  access?: string;
  plot_shape?: string;
  relief?: string;
  restrictions?: string;
  documents?: string;
  preferences?: string;
  client_category?: string;
  tags?: string;
  premise_type?: string;
  finishing?: string;
  contract_type?: string;
  contract_kind?: string;
  reason?: string;
  status_comment?: string;
  resume_date?: string;
  created_at: string;
  // Рантайм-поле (не в БД): ближайшая невыполненная задача клиента
  next_action?: { id: number; title: string; due_date: string } | null;
}

export type ClientFormData = Omit<Client, "id" | "created_at" | "next_action"> & { contractAuto?: boolean };

export { CLIENT_FUNNEL_COLORS as completedColors } from "./client-status";

export function getInitials(name: string): string {
  const parts = (name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts[1]?.[0] || "")).toUpperCase();
}
