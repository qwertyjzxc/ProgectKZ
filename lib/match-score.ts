import { propertyDirection, propertyPriceFor } from "@/lib/deal-object-catalog";
import { formatMoney } from "@/lib/format";
import type { Client } from "@/lib/client-types";

export type RequestRow = Pick<Client, "id" | "name" | "type" | "amount" | "amount_min" | "district" |
  "jk" | "rooms" | "area" | "area_min" | "area_max" | "area_unit" | "broker" | "completed" | "furniture">;

export interface OfferRow {
  id: string;
  krisha_id?: number;
  property_type?: string;
  prop_type?: string;
  price: number;
  rental_price?: number;
  deal_type: string;
  rooms: string | number;
  district: string;
  address: string;
  complex_name: string;
  area: string | number;
  area_unit?: string;
  created_at: string;
}

const aliases = {
  flat: ["квартира", "квартиры"],
  house: ["дом", "дома"],
  office: ["коммерческая недвижимость", "помещение", "помещения"],
  land: ["земля", "участок", "земельный участок"],
};
type Kind = keyof typeof aliases;
const kinds = Object.keys(aliases) as Kind[];
function kind(type?: string) {
  const label = type?.trim().toLowerCase();
  return label ? kinds.find(key => aliases[key].includes(label)) ?? null : null;
}

// PostgreSQL с локалью C не меняет регистр кириллицы. Шаблон строится
// только из известных названий. Точное сравнение с trim остаётся в scorePair.
export function candidatePattern(types: Set<Kind | null>) {
  return kinds.filter(key => types.has(key)).flatMap(key => aliases[key])
    .map(label => label.replace(/[а-я]/g, c => "[" + c + c.toUpperCase() + "]")).join("|");
}

function words(value: string) {
  return value.toLowerCase().replaceAll("ё", "е").replace(/[^\p{L}\d]+/gu, " ").trim();
}

function areaFactor(unit: string) {
  if (/га/i.test(unit)) return 10000;
  if (/сот/i.test(unit)) return 100;
  return 1;
}

function roomChoices(value: string) {
  const numbers = value.match(/\d+/g)?.map(Number) ?? [];
  if (numbers.length === 2 && /[-–—]/.test(value)) {
    return (n: number) => n >= numbers[0] && n <= numbers[1];
  }
  return (n: number) => numbers.includes(n) || (numbers.some(min => value.includes(min + "+") && n >= min));
}

// Compile client preferences once, including when counting matches for an entire page.
export function prepareRequest(client: RequestRow, rent: boolean) {
  const type = kind(client.type);
  const places = (value: string) => (value || "").split(/[,;]+/).map(words)
    .map(place => place.replace(/^(жк|мкр|район|микрорайон) /, "").replace(/ район$/, "")).filter(Boolean);
  const districts = places(client.district);
  const complexes = places(client.jk);
  const rooms = String(client.rooms ?? "");
  const acceptsRooms = roomChoices(rooms);
  const factor = type === "land" ? areaFactor(client.area_unit || "сот") : 1;
  const oldArea = !client.area_min && !client.area_max ? Number(String(client.area ?? "").replace(",", ".")) || 0 : 0;
  return {
    type, direction: rent ? "arenda" : "pokupka", districts, complexes,
    minArea: (Number(client.area_min) || oldArea) * factor,
    maxArea: (Number(client.area_max) || oldArea) * factor,
    min: Number(client.amount_min) || 0, max: Number(client.amount) || 0,
    rooms: type !== "land" && type !== "office" && /[1-9]/.test(rooms) ? acceptsRooms : null,
    furniture: client.furniture && client.furniture !== "Любая" ? client.furniture : null,
  };
}

export function prepareOffer(row: OfferRow) {
  const text = String(row.area || "").trim();
  const size = parseFloat(text.replace(",", "."));
  const type = kind(row.property_type || row.prop_type);
  const unit = row.area_unit || text;
  const unknownLandUnit = type === "land" && !/сот|га|м²|м2/i.test(unit);
  return {
    row, type, direction: propertyDirection(row.deal_type),
    rooms: parseInt(String(row.rooms), 10),
    area: unknownLandUnit ? 0 : size * areaFactor(unit),
    location: " " + words([row.district, row.address, row.complex_name].join(" ")) + " ",
  };
}

export function scorePair(request: ReturnType<typeof prepareRequest>, offer: ReturnType<typeof prepareOffer>, explain = true) {
  if (!request.type || request.type !== offer.type) return null;
  if (offer.direction !== "both" && offer.direction !== request.direction) return null;
  const price = propertyPriceFor(offer.row, request.direction);
  const reasons: string[] = [];
  const warnings: string[] = [];
  let weight = 0;
  let earned = 0;
  function criterion(points: number, fraction: number, message: string) {
    weight += points;
    earned += points * fraction;
    if (!explain) return;
    if (fraction === 1) reasons.push(message);
    else warnings.push(message);
  }

  if (request.min || request.max) {
    if (price <= 0) criterion(30, 0, "Цена не указана");
    else if (request.max && price > request.max) {
      const over = price - request.max;
      // Beyond 20% over budget this is no longer a nearby alternative.
      if (over > request.max * 0.2) return null;
      criterion(30, Math.max(0, 1 - over / (request.max * 0.1)), explain ? "Выше бюджета на " + formatMoney(over) : "");
    } else if (price < request.min) {
      criterion(30, 0.5, explain ? "Ниже бюджета на " + formatMoney(request.min - price) : "");
    } else criterion(30, 1, "В пределах бюджета");
  }
  function location(choices: string[], points: number, label: string) {
    if (!choices.length) return;
    const found = choices.some(place => offer.location.includes(" " + place + " "));
    criterion(points, found ? 1 : 0, label + (found ? " совпадает" : " не подтверждён"));
  }
  location(request.districts, 25, "Район");
  location(request.complexes, 15, "ЖК");
  if (request.rooms) {
    const ok = offer.rooms > 0 && request.rooms(offer.rooms);
    criterion(20, ok ? 1 : 0, ok ? "Количество комнат подходит" : offer.rooms > 0 ? "Другое количество комнат" : "Комнаты не указаны");
  }
  if (request.minArea || request.maxArea) {
    const ok = offer.area >= request.minArea && (!request.maxArea || offer.area <= request.maxArea);
    const known = offer.area > 0;
    criterion(request.type === "land" || request.type === "office" ? 25 : 10, known && ok ? 1 : 0,
      !known ? "Площадь не подтверждена" : ok ? "Площадь подходит" : "Площадь вне диапазона");
  }
  if (!earned) return null;
  // Neither catalogue stores furnished status as a structured field.
  if (explain && request.furniture) warnings.push("Уточните меблировку («" + request.furniture + "»)");
  return { score: Math.round(100 * earned / weight), reasons, warnings, price };
}
