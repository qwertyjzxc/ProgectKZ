import { formatNumber } from "./format";

export type PropertyTitleFields = {
  title?: unknown;
  address?: unknown;
  complex_name?: unknown;
  district?: unknown;
  city?: unknown;
  property_type?: unknown;
  prop_type?: unknown;
  origin_deal_table?: unknown;
  origin_deal_id?: unknown;
  rooms?: unknown;
  area?: unknown;
  area_unit?: unknown;
  krisha_id?: unknown;
};

const dealTypes: Record<string, string> = {
  deals_kvartiry: "Квартира",
  deals_pomescheniya: "Помещение",
  deals_zemlya: "Участок",
};

function descriptive(value: unknown): string {
  const text = typeof value === "string" ? value.trim() : "";
  return /[\p{L}]/u.test(text) ? text : "";
}

// The display label is made from property data; the stored legacy title is ignored.
export function propertyDisplayTitle(property: PropertyTitleFields): string {
  const type = descriptive(property.property_type) || descriptive(property.prop_type) || dealTypes[String(property.origin_deal_table ?? "")] || "";
  const rooms = Number.parseInt(String(property.rooms ?? ""), 10);
  const apartment = /^квартир[аы]$/i.test(type);
  const name = apartment && Number.isInteger(rooms) && rooms > 0 ? `${rooms}-комнатная квартира` : type;
  const location = descriptive(property.address) || descriptive(property.complex_name) || descriptive(property.district) || descriptive(property.city);
  const area = Number(property.area);
  const areaLabel = Number.isFinite(area) && area > 0 ? `${formatNumber(area)} ${descriptive(property.area_unit) || "м²"}` : descriptive(property.area);
  const detail = location || areaLabel || (!apartment && !/^(помещени[ея]|участок|земля)$/i.test(type) && rooms > 0 ? `${rooms} комн.` : "");
  if (name || detail) return [name || "Объект недвижимости", detail].filter(Boolean).join(" · ");
  return property.krisha_id ? "Krisha №" + property.krisha_id : "Объект недвижимости";
}
