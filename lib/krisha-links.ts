import {
  KRISHA_BUILDING_TYPES, KRISHA_CONDITIONS, KRISHA_SELLERS,
} from "./krisha-filters";

export interface KrishaParams {
  dealType?: string;
  propType?: string;
  district?: string;
  jc?: string;
  rooms?: string;
  budgetFrom?: string;
  budgetTo?: string;
  owner?: string;
  // Расширенные фильтры (ТЗ п.15.8)
  areaFrom?: string;
  areaTo?: string;
  floorFrom?: string;
  floorTo?: string;
  yearFrom?: string;
  yearTo?: string;
  condition?: string;
  buildingType?: string;
  seller?: string;
}

const CITY = "shymkent";

export const KRISHA_PROP_CATEGORIES: Record<string, string> = {
  "Квартира": "kvartiry",
  "Дом": "doma-dachi",
  "Участок": "uchastkov",
  "Помещение": "kommercheskaya-nedvizhimost",
  // slug-и ниже сверены по памяти (см. примечание у KRISHA_BUILDING_TYPES)
  "Гараж": "garazhi",
  "Бизнес": "biznes",
  "База": "bazy-zavody",
  "Зарубежная": "zarubezhnaya-nedvizhimost",
};

const DISTRICTS: Record<string, string> = {
  "Абайский": "shymkent-abajskij",
  "Абайский район": "shymkent-abajskij",
  "Аль-Фарабийский": "shymkent-al-farabijskij",
  "Аль-Фарабийский район": "shymkent-al-farabijskij",
  "Енбекшинский": "shymkent-enbekshinskij",
  "Енбекшинский район": "shymkent-enbekshinskij",
  "Каратауский": "karatauskij",
  "Каратауский район": "karatauskij",
  "Туранский": "shymkent-turan",
  "Туранский район": "shymkent-turan",
};

export function buildKrishaUrl(params: KrishaParams, page = 1): string {
  const section = params.dealType === "Аренда" ? "arenda" : "prodazha";
  const category = KRISHA_PROP_CATEGORIES[params.propType || ""] || "kvartiry";

  const search = new URLSearchParams();
  if (page > 1) search.set("page", String(page));
  if (params.rooms) {
    const rooms = params.rooms === "5+" ? "5.100" : params.rooms;
    search.set("das[live.rooms]", rooms);
  }
  if (params.budgetFrom) search.set("das[price][from]", params.budgetFrom);
  if (params.budgetTo) search.set("das[price][to]", params.budgetTo);
  if (params.jc) search.set("das[words]", params.jc);
  if (params.areaFrom) search.set("das[live.square][from]", params.areaFrom);
  if (params.areaTo) search.set("das[live.square][to]", params.areaTo);
  if (params.floorFrom) search.set("das[flat.floor][from]", params.floorFrom);
  if (params.floorTo) search.set("das[flat.floor][to]", params.floorTo);
  if (params.yearFrom) search.set("das[house.year][from]", params.yearFrom);
  if (params.yearTo) search.set("das[house.year][to]", params.yearTo);
  if (params.buildingType && KRISHA_BUILDING_TYPES[params.buildingType]) search.set("das[flat.building]", KRISHA_BUILDING_TYPES[params.buildingType]);
  if (params.condition && KRISHA_CONDITIONS[params.condition]) search.set("das[flat.renovation]", KRISHA_CONDITIONS[params.condition]);
  if (params.seller && KRISHA_SELLERS[params.seller]) search.set("das[who]", KRISHA_SELLERS[params.seller]);

  const districtSlug = DISTRICTS[params.district || ""];
  const owner = params.owner?.match(/^\d+$/)?.[0];
  const base = `https://krisha.kz/${section}/${category}/${owner ? owner + "/" : ""}${CITY}/`;
  const path = districtSlug ? base + districtSlug + "/" : base;
  const qs = search.toString();
  return qs ? path + "?" + qs : path;
}

export function krishaListingUrl(id: number | string): string {
  return `https://krisha.kz/a/show/${id}`;
}

export function parseKrishaListingLink(value: string): { id: number; url: string } | null {
  try {
    const input = value.trim();
    const url = new URL(/^https?:\/\//i.test(input) ? input : "https://" + input);
    if (!["krisha.kz", "www.krisha.kz"].includes(url.hostname) || url.port || url.username || url.password) return null;
    const match = /^\/a\/show\/(\d+)\/?$/.exec(url.pathname);
    if (!match) return null;
    const id = Number(match[1]);
    return Number.isSafeInteger(id) && id > 0 ? { id, url: krishaListingUrl(id) } : null;
  } catch {
    return null;
  }
}
