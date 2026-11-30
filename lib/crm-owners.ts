export const OWNER_STATUS_LABELS = { active: "Активный", paused: "Приостановлен", archived: "Архив" } as const;
export const OWNER_PARTY_TYPES = ["Физическое лицо", "Юридическое лицо"] as const;
export const LEGACY_OWNER_CATEGORIES = ["kvartiry", "pomescheniya", "doma", "zemlya"] as const;
export const OWNER_OBJECT_TYPES = ["Квартира", "Дом", "Помещение", "Участок"] as const;

export interface CrmOwner {
  id: number;
  name: string;
  phone: string | null;
  party_type: string | null;
  source: string | null;
  broker_id: number | null;
  broker: string | null;
  status: keyof typeof OWNER_STATUS_LABELS;
  notes: string | null;
  documents: string | null;
  legacy_table: string | null;
  legacy_id: number | null;
  legacy_data: Record<string, unknown> | null;
}

export interface OwnerObject {
  source: "ours" | "krisha";
  id: string;
  title: string;
  address: string;
  type: string;
  active: boolean;
}

export interface OwnerDeal {
  id: number;
  title: string;
  type: string;
  category: string;
  date: string;
  amount: number;
}
