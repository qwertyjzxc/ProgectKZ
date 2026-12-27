import { NextResponse } from "next/server";
import { requireUser } from "@/lib/route-auth";
import { parseKrishaListingLink } from "@/lib/krisha-links";
import { krishaPreview } from "@/lib/krisha-preview";
import { safeKrishaImage } from "@/lib/krisha-preview-image";

const cooldowns = new Map<string, number>();
let pausedUntil = 0;

async function readHead(url: string) {
  const response = await fetch(url, {
    redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(15000),
    headers: { Accept: "text/html" },
  });
  if ([403, 429].includes(response.status)) pausedUntil = Date.now() + 600_000;
  if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) {
    await response.body?.cancel();
    if (response.status === 404 || response.status === 410) throw new Error("missing");
    return "";
  }
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder();
  let html = "";
  try {
    while (html.length < 256_000) {
      const { done, value } = await reader.read();
      if (done) break;
      html += decoder.decode(value, { stream: true });
      const end = html.toLowerCase().indexOf("</head>");
      if (end >= 0) return html.slice(0, end);
    }
    return html.slice(0, 256_000);
  } finally {
    await reader.cancel();
  }
}

function metadata(head: string) {
  const fields = new Map<string, string>();
  for (const [tag] of head.matchAll(/<meta\s[^>]{1,8192}>/gi)) {
    const attrs = new Map<string, string>();
    for (const [, name, , value] of tag.matchAll(/\s(property|name|content)\s*=\s*(["'])([\s\S]*?)\2/gi)) {
      attrs.set(name.toLowerCase(), value);
    }
    const key = (attrs.get("property") || attrs.get("name"))?.toLowerCase();
    const content = attrs.get("content");
    if (key && content && !fields.has(key)) {
      fields.set(key, content.replace(/&nbsp;|&#160;/g, " ").replace(/&quot;/g, '"')
        .replace(/&#39;/g, "'").replace(/&amp;/g, "&").trim());
    }
  }
  return fields;
}

export async function POST(request: Request) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const body = await request.json().catch(() => null);
  const link = parseKrishaListingLink(typeof body?.url === "string" ? body.url : "");
  if (!link) return NextResponse.json({ error: "Нужна ссылка на объявление Krisha.kz" }, { status: 400 });
  const now = Date.now();
  for (const [user, until] of cooldowns) if (until <= now) cooldowns.delete(user);
  if (pausedUntil > now || cooldowns.has(gate.user.id)) {
    return NextResponse.json({ error: "Запросы превью временно ограничены. Можно сохранить ссылку или заполнить поля вручную." }, { status: 429 });
  }
  cooldowns.set(gate.user.id, now + 5000);
  const unavailable = () => NextResponse.json({
    error: "Krisha не вернула превью. Можно сохранить ссылку или вставить содержимое объявления.",
  }, { status: 422 });
  try {
    const head = await readHead(link.url);
    if (pausedUntil > Date.now()) {
      return NextResponse.json({ error: "Krisha ограничила доступ. Запросы превью приостановлены на 10 минут." }, { status: 429 });
    }
    const fields = metadata(head);
    const title = fields.get("og:title") || fields.get("twitter:title");
    if (!title || /капч|captcha|архив|удалено|не найден|проверка доступа|заблокирован/i.test(title)) return unavailable();
    const canonical = fields.get("og:url");
    if (canonical && parseKrishaListingLink(canonical)?.id !== link.id) return unavailable();
    const description = fields.get("og:description") || fields.get("description") || "";
    const image = safeKrishaImage(fields.get("og:image:secure_url") || fields.get("og:image") || fields.get("twitter:image"));
    const item = krishaPreview(link.id, {
      title, image, description,
      price: fields.get("product:price:amount") || fields.get("og:price:amount"),
    });
    if (!item || (!item.prop_type && !item.price && !item.rooms && !item.area)) return unavailable();
    return NextResponse.json({ preview: {
      title: item.title, image, description: item.description, price: item.price ? String(item.price) : "",
      rooms: item.rooms, area: item.area, floor: item.floor, district: item.district,
      complex_name: item.complex_name, prop_type: item.prop_type, deal_type: item.deal_type,
    } });
  } catch (error) {
    if (error instanceof Error && error.message === "missing") {
      return NextResponse.json({ error: "Объявление не найдено. Проверьте ссылку." }, { status: 404 });
    }
    return NextResponse.json({ error: "Не удалось подключиться к Krisha. Можно сохранить ссылку или вставить содержимое объявления." }, { status: 502 });
  }
}
