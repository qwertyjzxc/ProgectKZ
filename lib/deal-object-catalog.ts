import { propertyDisplayTitle, type PropertyTitleFields } from "@/lib/property-title";

export const DEAL_OBJECT_CATEGORIES = [
  { value: "properties", label: "Наши объекты", placeholder: "Адрес, ЖК или тип объекта" },
  { value: "objects", label: "Сохранённые с Крыши", placeholder: "Адрес, ЖК или тип объекта" },
] as const;

export type DealObjectRef = { source: "ours" | "krisha"; id: string };
export type DealObjectPreview = { title: string; address: string; owner: { id: number; name: string } };

export function dealObjectPreview(row: PropertyTitleFields & {
  title?: string | null; address?: string | null; crm_owner_id: number; owner_name: string;
}): DealObjectPreview {
  return { title: propertyDisplayTitle(row), address: row.address ?? "", owner: { id: row.crm_owner_id, name: row.owner_name } };
}

export function parseDealObjectRef(source: unknown, id: unknown): DealObjectRef | null {
  if (typeof id !== "string") return null;
  if (source === "ours" && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) return { source, id };
  if (source === "krisha" && /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id))) return { source, id };
  return null;
}

export function catalogDirection(value: unknown) {
  if (value === "arenda" || value === "Аренда") return "arenda";
  if (value === "pokupka" || value === "prodaja" || value === "Продажа") return "pokupka";
  return null;
}

export function propertyDirection(value: unknown) {
  return value === "both" ? "both" : catalogDirection(value);
}

export function propertyDirectionLabel(value: unknown) {
  const direction = propertyDirection(value);
  return direction === "both" ? "Аренда и продажа" : direction === "arenda" ? "Аренда" : direction === "pokupka" ? "Продажа" : "";
}

export function propertySupportsDirection(value: unknown, direction: string) {
  const offer = propertyDirection(value);
  return !offer || offer === "both" || offer === direction;
}

export function propertyPriceFor(property: { deal_type?: unknown; price?: unknown; rental_price?: unknown }, direction?: string | null) {
  return Number(property.deal_type === "both" && direction === "arenda" ? property.rental_price : property.price) || 0;
}
