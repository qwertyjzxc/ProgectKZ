import { buildKrishaListing, type KrishaListing } from "@/lib/krisha";
import { KRISHA_PROP_TYPES } from "@/lib/krisha-filters";
import { krishaListingUrl } from "@/lib/krisha-links";
import { safeKrishaImage } from "@/lib/krisha-preview-image";

function field(value: unknown, max: number) {
  if (typeof value !== "string" && typeof value !== "number") return "";
  return String(value).replace(/\0/g, "").trim().slice(0, max);
}

function propertyType(title: string) {
  if (/квартир/i.test(title)) return "Квартира";
  if (/помещени|офис|склад/i.test(title)) return "Помещение";
  if (/дом[ауы]?(?![а-яё])|коттедж|дач[аиу]/i.test(title)) return "Дом";
  if (/участ(?:ок|ка)|земл[яи]/i.test(title)) return "Участок";
  return "";
}

function direction(title: string) {
  if (/аренд|сдам|сда[её]тся|в месяц|\/мес/i.test(title)) return "Аренда";
  if (/прода[мжюёе]|купить/i.test(title)) return "Продажа";
  return "";
}

// Данные с открытой пользователем страницы. Сервер не загружает объявление или фото.
export function krishaPreview(id: number, input: unknown): KrishaListing | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  const raw = input as Record<string, unknown>;
  const title = field(raw.title, 300);
  const description = field(raw.description, 4000);
  const priceText = field(raw.price, 100) || title.match(/\d[\d\s]*\s*(?:₸|〒|тг|тенге)/i)?.[0] || "";
  const deal = field(raw.deal_type, 40);
  const type = field(raw.prop_type, 40);
  const listing = buildKrishaListing({
    krisha_id: id,
    krisha_url: krishaListingUrl(id),
    title: title || "Объявление Krisha №" + id,
    description,
    address: field(raw.address, 300),
    price_text: priceText,
    prop_type: KRISHA_PROP_TYPES.includes(type) ? type : propertyType(title),
    deal_type: ["Аренда", "Продажа"].includes(deal) ? deal : direction(title + " " + priceText),
  });
  const area = title.match(/(\d+(?:[.,]\d+)?)\s*(м²|м2|сот(?:ок)?|га)/i);
  const price = Number(priceText.replace(/\s/g, "").match(/^(?:цена:?)?(\d+)(?=[₸〒]|тг|тенге|$|\/)/i)?.[1]);
  listing.price = Number.isSafeInteger(price) && price > 0 ? price : 0;
  listing.image_url = safeKrishaImage(raw.image);
  listing.rooms = field(raw.rooms, 40) || listing.rooms;
  listing.area = field(raw.area, 40) || listing.area || (area ? area[1].replace(",", ".") + " " + area[2] : "");
  listing.floor = field(raw.floor, 40) || listing.floor;
  listing.district = field(raw.district, 100) || listing.district;
  listing.complex_name = field(raw.complex_name, 150) || listing.complex_name;
  return listing;
}
