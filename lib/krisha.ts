import {
  KRISHA_BUILDING_TYPES, KRISHA_CONDITIONS, KRISHA_SELLERS,
} from "./krisha-filters";
export { OWN_KRISHA_PROFILE_ID, KRISHA_PROP_TYPES, KRISHA_PROP_TYPE_LABELS } from "./krisha-filters";

export interface KrishaListing {
  krisha_id: number;
  owner_id: number | null;
  deal_type: string;
  prop_type: string;
  title: string;
  price: number;
  price_text: string;
  rooms: string;
  area: string;
  floor: string;
  address: string;
  description: string;
  image_url: string;
  krisha_url: string;
  // Поля карточки (ТЗ п.15.9): берутся из карточки выдачи, если Krisha их отдаёт
  district: string;
  complex_name: string;
  listing_updated: string;
}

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

export interface KrishaBatch {
  items: KrishaListing[];
  pagesFetched: number;
  totalPages: number;
}

export interface KrishaPageProgress {
  page: number;
  totalPages: number;
  items: KrishaListing[];
  pagesFetched: number;
}

const CITY = "shymkent";
export const MAX_KRISHA_PAGES = 504;

// Все категории, которые синхронизируются с krisha.kz в базу
export const KRISHA_CATEGORIES = [
  { dealType: "Продажа", propType: "Квартира" },
  { dealType: "Аренда", propType: "Квартира" },
  { dealType: "Продажа", propType: "Дом" },
  { dealType: "Аренда", propType: "Дом" },
  { dealType: "Продажа", propType: "Участок" },
  { dealType: "Продажа", propType: "Помещение" },
  { dealType: "Аренда", propType: "Помещение" },
];

const PROP_CATEGORIES: Record<string, string> = {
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
  const category = PROP_CATEGORIES[params.propType || ""] || "kvartiry";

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
  const base = `https://krisha.kz/${section}/${category}/${params.owner ? params.owner + "/" : ""}${CITY}/`;
  const path = districtSlug ? base + districtSlug + "/" : base;
  const qs = search.toString();
  return qs ? path + "?" + qs : path;
}

export function detectTotalPages(html: string): number {
  const re = /data-page="(\d+)"/g;
  let m: RegExpExecArray | null;
  let max = 0;
  while ((m = re.exec(html)) !== null) {
    const n = parseInt(m[1], 10);
    if (n > max) max = n;
  }
  return max;
}

export function parseKrishaListings(
  html: string,
  dealType: string,
  propType: string
): KrishaListing[] {
  const chunks = html.split('class="a-card a-storage').slice(1);
  const results: KrishaListing[] = [];

  for (const chunk of chunks) {
    const idMatch = chunk.match(/data-product-id="(\d+)"/);
    if (!idMatch) continue;

    const titleMatch = chunk.match(/class="a-card__title[^"]*"[^>]*>([^<]*)</);
    const priceMatch = chunk.match(/<div class="a-card__price">([\s\S]*?)<\/div>/);
    const subtitleMatch = chunk.match(/class="a-card__subtitle[^"]*">\s*([^<]+)/);
    const descMatch = chunk.match(/class="a-card__text-preview">([\s\S]*?)<\/div>/);
    const imageMatch = chunk.match(/data-full-src="([^"]+)"/);
    const urlMatch = chunk.match(/href="(\/a\/show\/\d+)"/);
    const ownerMatch = chunk.match(/href="[^"]*\/a\/users\/(\d+)"/) || chunk.match(/data-user-id="(\d+)"/);

    const title = titleMatch ? titleMatch[1].trim() : "";
    const priceRaw = priceMatch
      ? priceMatch[1].replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim()
      : "";
    const priceNum = priceMatch
      ? parseInt((priceMatch[1].replace(/&nbsp;|\s+/g, "").match(/\d{4,}/) || ["0"])[0], 10) || 0
      : 0;

    const stripTags = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
    const address = subtitleMatch ? subtitleMatch[1].trim() : "";
    // Район: «Абайский р-н» в адресе; ЖК: «ЖК Otau City» в заголовке/описании/адресе
    const districtMatch = address.match(/([А-ЯЁA-Zа-яё\-]+ский\s*р-?н(?:\.|айон)?)/i);
    const complexMatch = (title + " " + address + " " + stripTags(descMatch ? descMatch[1] : "")).match(/ЖК\s*[«"]?([^,.;·«»"<\n]{2,40})/i);
    // Дата обновления в карточке выдачи (блок статистики/даты) — если Krisha её отдаёт
    const statsMatch = chunk.match(/class="(?:card-stats__item|a-card__stats-item|a-card__date)[^"]*"[^>]*>([\s\S]*?)<\/(?:div|span)>/);

    const roomsMatch = title.match(/(\d+)-комнатн/);
    const areaMatch = title.match(/·\s*([\d.,]+)\s*м²/);
    const floorMatch = title.match(/в\s+(\d+)\s*\/\s*(\d+)/);

    let imageUrl = imageMatch ? imageMatch[1] : "";
    imageUrl = imageUrl.replace(/-full\.(webp|jpe?g)$/i, "-400x300.jpg");

    results.push({
      krisha_id: parseInt(idMatch[1], 10),
      owner_id: ownerMatch ? parseInt(ownerMatch[1], 10) : null,
      deal_type: dealType,
      prop_type: propType,
      title,
      price: priceNum,
      price_text: priceRaw,
      rooms: roomsMatch ? roomsMatch[1] + "-комн." : "",
      area: areaMatch ? areaMatch[1].replace(",", ".") + " м²" : "",
      floor: floorMatch ? floorMatch[1] + "/" + floorMatch[2] : "",
      address,
      description: descMatch ? descMatch[1].replace(/<[^>]+>/g, "").trim() : "",
      image_url: imageUrl,
      krisha_url: urlMatch ? "https://krisha.kz" + urlMatch[1] : "",
      district: districtMatch ? districtMatch[1].trim() : "",
      complex_name: complexMatch ? complexMatch[1].trim() : "",
      listing_updated: statsMatch ? stripTags(statsMatch[1]).slice(0, 40) : "",
    });
  }

  return results;
}

export async function fetchKrishaHtml(url: string): Promise<string> {
  const response = await fetch(url, {
    headers: {
      "User-Agent":
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36",
      "Accept-Language": "ru-RU,ru;q=0.9,en;q=0.8",
      Accept: "text/html,application/xhtml+xml",
      Referer: "https://krisha.kz/",
    },
    cache: "no-store",
  });

  if (!response.ok) {
    throw new Error(`Krisha.kz вернул статус ${response.status}`);
  }

  const html = await response.text();
  if (html.length < 10_000 || /captcha/i.test(html.slice(0, 4000))) {
    throw new Error("Krisha.kz не отдал список объявлений (возможна защита от ботов)");
  }

  return html;
}

export async function fetchKrishaListings(params: KrishaParams): Promise<KrishaListing[]> {
  const html = await fetchKrishaHtml(buildKrishaUrl(params, 1));
  const dealType = params.dealType === "Аренда" ? "Аренда" : "Продажа";
  const propType = params.propType || "Квартира";
  return parseKrishaListings(html, dealType, propType);
}

export async function fetchAllKrishaListings(
  params: KrishaParams,
  maxPages: number,
  onPage?: (progress: KrishaPageProgress) => void | Promise<void>,
  // Эпоха-мс (Date.now()): когда бюджет времени исчерпан, обход останавливается
  // ДО следующей страницы — чтобы serverless-функция успела ответить, а не была
  // убита по maxDuration посреди запроса. pagesFetched < totalPages → вызывающий
  // поймёт, что обход неполный.
  stopByMs?: number
): Promise<KrishaBatch> {
  const dealType = params.dealType === "Аренда" ? "Аренда" : "Продажа";
  const propType = params.propType || "Квартира";
  const limit = Math.max(1, Math.min(MAX_KRISHA_PAGES, maxPages));

  const seen = new Map<number, KrishaListing>();
  let totalPages = 0;
  let pagesFetched = 0;
  const delayMs = 400;

  for (let page = 1; page <= limit; page++) {
    if (stopByMs && Date.now() > stopByMs) break;
    let html: string;
    try {
      html = await fetchKrishaHtml(buildKrishaUrl(params, page));
    } catch (e) {
      if (page === 1) throw e;
      break;
    }

    if (page === 1) {
      totalPages = detectTotalPages(html);
    }

    const items = parseKrishaListings(html, dealType, propType);
    for (const it of items) seen.set(it.krisha_id, it);
    pagesFetched += 1;

    if (onPage) {
      await onPage({ page, totalPages, items, pagesFetched });
    }

    if (items.length === 0) break;

    if (page < limit) await new Promise((r) => setTimeout(r, delayMs));
  }

  return {
    items: Array.from(seen.values()),
    pagesFetched,
    totalPages,
  };
}


// ── Страница объявления (ТЗ п.15.11: описание, фото, даты, состояние) ────────
export interface KrishaDetails {
  description: string;
  photos: string[];
  published: string;
  updated: string;
  // «Состояние», «Год постройки», «Тип дома» и т.п. — как подписано на Krisha
  attrs: Record<string, string>;
}

const decodeEntities = (t: string) =>
  t.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&laquo;/g, "«").replace(/&raquo;/g, "»");
const cleanText = (h: string) =>
  decodeEntities(h.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, " ")).replace(/[ \t]+/g, " ").replace(/\n\s+/g, "\n").trim();

// Разбор HTML страницы /a/show/<id>. Структура Krisha могла измениться, поэтому
// каждое поле берётся по нескольким признакам и при неудаче остаётся пустым —
// карточка объекта в CRM показывает только то, что удалось найти.
export function parseKrishaDetails(html: string): KrishaDetails {
  const attrs: Record<string, string> = {};
  const attrRe = /offer__info-title">\s*([^<]+?)\s*<[\s\S]{0,300}?offer__advert-short-info">\s*([\s\S]*?)\s*<\/div>/g;
  let m: RegExpExecArray | null;
  while ((m = attrRe.exec(html)) !== null) {
    const k = cleanText(m[1]);
    const v = cleanText(m[2]);
    if (k && v && !attrs[k]) attrs[k] = v;
  }

  let description = "";
  const descBlock = html.match(/class="[^"]*(?:offer__description|js__description)[^"]*"[^>]*>([\s\S]*?)<\/div>/);
  if (descBlock) description = cleanText(descBlock[1]);
  if (!description) {
    const og = html.match(/<meta[^>]+(?:property="og:description"|name="description")[^>]+content="([^"]*)"/i)
      || html.match(/<meta[^>]+content="([^"]*)"[^>]+(?:property="og:description"|name="description")/i);
    if (og) description = decodeEntities(og[1]).trim();
  }

  // Фото: уникальные по «базе» адреса (без суффикса размера), до 12 штук
  const photos: string[] = [];
  const seen = new Set<string>();
  const photoRe = /https?:\\?\/\\?\/[^"'\s<>]+?\.(?:jpe?g|webp)/gi;
  while ((m = photoRe.exec(html)) !== null && photos.length < 12) {
    const url = m[0].replace(/\\\//g, "/").replace(/\\u002F/gi, "/");
    if (!/photos?|alafoto|krisha|kcdn|alma/i.test(url)) continue;
    const base = url.replace(/-(?:\d+x\d+|full|small|thumb)\.(?:jpe?g|webp)$/i, "");
    if (seen.has(base)) continue;
    seen.add(base);
    photos.push(url.replace(/-(?:\d+x\d+|small|thumb)\.(jpe?g|webp)$/i, "-750x470.$1"));
  }

  const pick = (re: RegExp) => { const x = html.match(re); return x ? x[1] : ""; };
  const published = pick(/"(?:addedAt|publishedAt|createdAt|dateAdded)"\s*:\s*"([^"]+)"/)
    || pick(/(?:Размещено|Опубликовано)[^<\d]{0,20}(\d{1,2}\s+[а-яё]+\.?\s*(?:\d{4})?)/i);
  const updated = pick(/"(?:updatedAt|renewedAt|dateUpdated|updated)"\s*:\s*"([^"]+)"/)
    || pick(/Обновлено[^<\d]{0,20}(\d{1,2}\s+[а-яё]+\.?\s*(?:\d{4})?)/i);

  return { description, photos, published, updated, attrs };
}

export async function fetchKrishaDetails(krishaId: number): Promise<KrishaDetails> {
  const html = await fetchKrishaHtml(`https://krisha.kz/a/show/${krishaId}`);
  return parseKrishaDetails(html);
}
