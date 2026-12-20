export const OWNER_STATUS_LABELS = { active: "Активный", paused: "Приостановлен", archived: "Архив" } as const;
export const OWNER_DIRECTION_STATUS_LABELS = { ...OWNER_STATUS_LABELS, completed: "Завершён" } as const;
export const OWNER_OBJECT_STATUS_FILTERS = { active: "Свободные", paused: "Сданные / занятые", completed: "Проданные", archived: "Архив", none: "Без объектов" } as const;
export type OwnerOfferCounts = { active: number; paused: number; completed: number; archived: number };
export interface OwnerObjectCounts {
  total: number;
  directions: Partial<Record<"arenda" | "pokupka" | "unknown", OwnerOfferCounts>>;
  locations: string[];
}
export const OWNER_PARTY_TYPES = ["Физическое лицо", "Юридическое лицо"] as const;
export const LEGACY_OWNER_CATEGORIES = ["kvartiry", "pomescheniya", "doma", "zemlya"] as const;
export const OWNER_OBJECT_TYPES = ["Квартира", "Дом", "Помещение", "Участок"] as const;

export const OWNER_OBJECT_FIELDS = {
  type: "Тип недвижимости", address: "Адрес", district: "Район", jk: "ЖК",
  rooms: "Комнаты", area: "Площадь", house_area: "Площадь дома, м²",
  land_area: "Площадь участка, сот", area_unit: "Единица площади", price: "Цена, ₸",
  premise_type: "Тип помещения", location_line: "Расположение", finishing: "Отделка",
  condition: "Состояние", contract_type: "Тип договора", contract_kind: "Вид договора", date: "Дата обращения",
} as const;

export type OwnerObjectField = keyof typeof OWNER_OBJECT_FIELDS;
export type OwnerObjectDetails = Partial<Record<OwnerObjectField, string>>;

export interface CrmOwner {
  id: number;
  name: string;
  phone: string | null;
  party_type: string | null;
  source: string | null;
  broker_id: number | null;
  broker: string | null;
  status: keyof typeof OWNER_STATUS_LABELS;
  rental_status?: "active" | "paused" | "completed" | null;
  sale_status?: "active" | "paused" | "completed" | null;
  object_counts?: OwnerObjectCounts;
  notes: string | null;
  documents: string | null;
  legacy_table: string | null;
  legacy_id: number | null;
  legacy_data: Record<string, unknown> | null;
  object_details?: OwnerObjectDetails | null;
}

const LEGACY_OBJECT_TYPES = {
  owners_kvartiry: "Квартира", owners_doma: "Дом",
  owners_pomescheniya: "Помещение", owners_zemlya: "Участок",
} as const;

export function readOwnerObjectDetails(owner: CrmOwner | null): OwnerObjectDetails {
  const values: OwnerObjectDetails = {};
  for (const field of Object.keys(OWNER_OBJECT_FIELDS) as OwnerObjectField[]) {
    const value = owner?.object_details?.[field] ?? owner?.legacy_data?.[field];
    if (typeof value === "string" || typeof value === "number") values[field] = String(value);
  }
  const legacyTable = owner?.legacy_table;
  if (owner?.object_details?.type === undefined && legacyTable && Object.hasOwn(LEGACY_OBJECT_TYPES, legacyTable)) {
    values.type = LEGACY_OBJECT_TYPES[legacyTable as keyof typeof LEGACY_OBJECT_TYPES];
  }
  return values;
}

export interface OwnerObject {
  source: "ours" | "krisha";
  id: string;
  title: string;
  address: string;
  type: string;
  direction: "arenda" | "pokupka" | "both" | null;
  price?: number;
  rentalPrice?: number | null;
  details?: string;
  status: string;
  archived: boolean;
}

export interface OwnerDeal {
  id: number;
  title: string;
  type: string;
  category: string;
  date: string;
  amount: number;
}
