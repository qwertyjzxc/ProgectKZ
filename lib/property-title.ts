import { formatNumber } from "./format";

type PropertyTitleFields = {
  title?: string | null;
  address?: string | null;
  complex_name?: string | null;
  district?: string | null;
  city?: string | null;
  property_type?: string | null;
  origin_deal_table?: string | null;
  origin_deal_id?: number | null;
  rooms?: number | null;
  area?: number | null;
  area_unit?: string | null;
};

const dealTypes: Record<string, string> = {
  deals_kvartiry: "Квартира",
  deals_pomescheniya: "Помещение",
  deals_zemlya: "Участок",
};

function descriptive(value?: string | null): string {
  const text = value?.trim() ?? "";
  return /[\p{L}]/u.test(text) ? text : "";
}

export function propertyDisplayTitle(property: PropertyTitleFields): string {
  const title = property.title?.trim() ?? "";
  const transferred = property.origin_deal_id != null;
  const numberedTitle = /^объект из сделки\s*[№#]?\s*\d+$/iu.test(title) || /^[№#]?\s*\d+$/u.test(title);
  if (title && !(transferred && numberedTitle)) return title;

  const type = descriptive(property.property_type) || dealTypes[property.origin_deal_table ?? ""] || "Объект недвижимости";
  const rooms = Number(property.rooms);
  const name = /^квартир[аы]$/i.test(type) && Number.isInteger(rooms) && rooms > 0
    ? `${rooms}-комнатная квартира` : type;
  const location = descriptive(property.address) || descriptive(property.complex_name)
    || descriptive(property.district) || descriptive(property.city);
  const area = Number(property.area);
  const detail = location || (area > 0 ? `${formatNumber(area)} ${property.area_unit || "м²"}` : "");
  return [name, detail].filter(Boolean).join(" · ");
}
