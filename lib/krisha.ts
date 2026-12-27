export { buildKrishaUrl, type KrishaParams } from "./krisha-links";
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

// Сырые поля карточки выдачи. Из них строится объявление, поэтому один и тот же
// сборщик используют HTML-парсер и локальная выгрузка (lib/krisha-export.ts):
// при смене разметки Krisha правится только этот файл.
export interface KrishaCardInput {
  krisha_id: number;
  owner_id?: number | null;
  deal_type: string;
  prop_type: string;
  title?: string;
  price_text?: string;
  address?: string;
  description?: string;
  image_url?: string;
  krisha_url?: string;
  listing_updated?: string;
}

const cardText = (value: unknown) => (typeof value === "string" ? value.trim() : "");

export function buildKrishaListing(card: KrishaCardInput): KrishaListing {
  const title = cardText(card.title);
  const address = cardText(card.address);
  const description = cardText(card.description);

  // Цена: «45 000 000 〒» → 45000000. Первое число от четырёх цифр, как на Krisha.
  const priceText = cardText(card.price_text).replace(/&nbsp;/g, " ").replace(/\s+/g, " ");
  const priceCompact = priceText.replace(/&nbsp;|\s+/g, "");
  const price = parseInt((priceCompact.match(/\d{4,}/) || ["0"])[0], 10) || 0;

  // Район: «Абайский р-н» в адресе; ЖК: «ЖК Otau City» в заголовке/описании/адресе
  const districtMatch = address.match(/([А-ЯЁA-Zа-яё\-]+ский\s*р-?н(?:\.|айон)?)/i);
  const complexMatch = (title + " " + address + " " + description).match(/ЖК\s*[«"]?([^,.;·«»"<\n]{2,40})/i);

  const roomsMatch = title.match(/(\d+)\s*-?\s*комнат/);
  const areaMatch = title.match(/·\s*([\d.,]+)\s*м²/);
  // Этаж бывает «в 5/9 этаже» и «2/5 этаж» — предлог «в» не обязателен.
  const floorMatch =
    title.match(/(?:в\s+)?(\d+)\s*\/\s*(\d+)\s*(?:этаж|эт\.?)/i) ||
    title.match(/в\s+(\d+)\s*\/\s*(\d+)/);

  const imageUrl = cardText(card.image_url).replace(/-full\.(webp|jpe?g)$/i, "-400x300.jpg");
  const ownerId = Number(card.owner_id);

  return {
    krisha_id: card.krisha_id,
    owner_id: Number.isSafeInteger(ownerId) && ownerId > 0 ? ownerId : null,
    deal_type: card.deal_type,
    prop_type: card.prop_type,
    title,
    price,
    price_text: priceText,
    rooms: roomsMatch ? roomsMatch[1] + "-комн." : "",
    area: areaMatch ? areaMatch[1].replace(",", ".") + " м²" : "",
    floor: floorMatch ? floorMatch[1] + "/" + floorMatch[2] : "",
    address,
    description,
    image_url: imageUrl,
    krisha_url: cardText(card.krisha_url),
    district: districtMatch ? districtMatch[1].trim() : "",
    complex_name: complexMatch ? complexMatch[1].trim() : "",
    listing_updated: cardText(card.listing_updated).slice(0, 40),
  };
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
    // Дата обновления в карточке выдачи (блок статистики/даты) — если Krisha её отдаёт
    const statsMatch = chunk.match(/class="(?:card-stats__item|a-card__stats-item|a-card__date)[^"]*"[^>]*>([\s\S]*?)<\/(?:div|span)>/);
    const stripTags = (h: string) => h.replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

    results.push(buildKrishaListing({
      krisha_id: parseInt(idMatch[1], 10),
      owner_id: ownerMatch ? parseInt(ownerMatch[1], 10) : null,
      deal_type: dealType,
      prop_type: propType,
      title: titleMatch ? titleMatch[1].trim() : "",
      price_text: priceMatch ? stripTags(priceMatch[1]) : "",
      address: subtitleMatch ? subtitleMatch[1].trim() : "",
      description: descMatch ? descMatch[1].replace(/<[^>]+>/g, "").trim() : "",
      image_url: imageMatch ? imageMatch[1] : "",
      krisha_url: urlMatch ? "https://krisha.kz" + urlMatch[1] : "",
      listing_updated: statsMatch ? stripTags(statsMatch[1]) : "",
    }));
  }

  return results;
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
