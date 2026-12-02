export type RecordOption = { table: string; id: string; title: string; detail: string };

export const GRANT_RECORD_TYPES = [
  { value: "clients_arenda", label: "Клиенты · аренда", placeholder: "Имя, адрес или номер договора" },
  { value: "clients_prodaja", label: "Клиенты · покупка", placeholder: "Имя, адрес или номер договора" },
  { value: "owners", label: "Собственники", placeholder: "Имя, адрес или ЖК" },
  { value: "properties", label: "Объекты CRM", placeholder: "Название, адрес или ЖК" },
  { value: "deals_kvartiry", label: "Сделки · квартиры", placeholder: "Название, клиент, адрес или договор" },
  { value: "deals_pomescheniya", label: "Сделки · коммерция", placeholder: "Название, клиент, адрес или договор" },
  { value: "deals_zemlya", label: "Сделки · дома и участки", placeholder: "Название, клиент, адрес или договор" },
  { value: "tasks", label: "Задачи", placeholder: "Название или связанная карточка" },
] as const;

export const OWNER_OBJECT_SOURCES = [
  { value: "properties", label: "Объекты CRM", placeholder: "Название, адрес или ЖК" },
  { value: "objects", label: "Krisha.kz", placeholder: "Название, адрес или ЖК" },
] as const;

export function recordOptionKey(record: Pick<RecordOption, "table" | "id">) {
  return record.table + ":" + record.id;
}
