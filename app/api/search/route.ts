import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { serviceClient } from "@/lib/supabase/service";
import { isAdminUser } from "@/lib/admin";
import { getPhoneVisibility, canSeePhone } from "@/lib/phone-visibility";
import { unauthorized } from "@/lib/route-auth";
import { clientListLink, ownerListLink, propertyListLink, dealListLink, taskListLink } from "@/lib/notify-links";
import type { SupabaseClient } from "@supabase/supabase-js";

export interface SearchHit {
  kind: string;
  title: string;
  subtitle: string;
  href: string;
}

const PER_SOURCE = 5;

type Row = Record<string, unknown>;
type Filter = { fields: string[]; phoneFields?: string[]; exact?: Array<{ field: string; value: string }> };

// Телефон в базе хранится как набрали («+7 707 200-50-17», «87072005017»), поэтому
// сравнивать подстроку по цифрам нельзя. Шаблон «%7%0%7%…» находит номер
// при любом форматировании.
function phonePattern(digits: string): string {
  const d = digits.length === 11 && (digits.startsWith("7") || digits.startsWith("8")) ? digits.slice(1) : digits;
  return "%" + d.split("").join("%") + "%";
}

function buildOr(q: string, f: Filter, phoneLike: boolean, pattern: string): string {
  const parts: string[] = [];
  for (const field of f.fields) parts.push(`${field}.ilike.%${q}%`);
  // по телефону ищем только когда запрос похож на номер: иначе «иван» гонит
  // лишний ilike по колонке phone
  if (phoneLike) for (const field of f.phoneFields || []) parts.push(`${field}.ilike.${pattern}`);
  for (const e of f.exact || []) parts.push(`${e.field}.eq.${e.value}`);
  return parts.join(",");
}

async function run(
  db: SupabaseClient,
  table: string,
  cols: string,
  or: string,
  map: (row: Row) => SearchHit | null
): Promise<SearchHit[]> {
  if (!or) return [];
  try {
    const { data, error } = await db.from(table).select(cols).or(or).limit(PER_SOURCE * 2);
    if (error || !data) return [];
    const out: SearchHit[] = [];
    for (const r of data as unknown as Row[]) {
      const h = map(r);
      if (h) out.push(h);
      if (out.length >= PER_SOURCE) break;
    }
    return out;
  } catch {
    return [];
  }
}

// «Договор 0725», «дог. 0725», «д. 0725», «№ 0725» → «0725»: ищем по самому номеру.
// Срабатывает только если в остатке есть цифра — обычные слова («Договорова») не трогаем.
const CONTRACT_PREFIX_RE = /^(?:договор[а-яё]*|дог\.?|д\.|№|#)\s*(?:№|#)?\s*(.*\d.*)$/i;
function stripContractPrefix(q: string): string {
  const m = q.match(CONTRACT_PREFIX_RE);
  const rest = m ? m[1].trim() : "";
  return rest.length >= 2 ? rest : q;
}

const money = (v: unknown) => (v ? Number(v).toLocaleString("ru-RU") + " ₸" : "");
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  // Убираем символы, ломающие синтаксис or()-фильтра PostgREST и ilike-шаблон
  const raw = (request.nextUrl.searchParams.get("q") || "").trim().replace(/[%_,()*"\\]/g, "");
  if (raw.length < 2) return NextResponse.json([]);
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  // Без сессии поиск не работает вовсе: раньше отдавал клиентов (с телефонами
  // в подсказках) всем подряд — это обход маскировки из phone-visibility.
  if (!user) return unauthorized();

  const digits = raw.replace(/\D/g, "");
  const phoneLike = /^[\d\s+\-]+$/.test(raw) && digits.length >= 4;
  const pattern = phoneLike ? phonePattern(digits) : "";
  const numericId = /^\d{1,12}$/.test(raw) ? raw : "";
  const uuid = UUID_RE.test(raw) ? raw.toLowerCase() : "";
  // для текстового поиска («Договор 0725» → «0725»); phoneLike/numericId/uuid считаются от исходной строки
  const text = stripContractPrefix(raw);

  const [isAdmin, vis] = await Promise.all([isAdminUser(user.id), getPhoneVisibility()]);
  const phoneOr = (phone: unknown, broker: unknown) =>
    canSeePhone(typeof broker === "string" ? broker : undefined, vis) ? String(phone || "") : "";
  // Поиск по номеру не должен работать как «оракул»: если телефон клиента
  // скрыт от этого пользователя, найти клиента по нему тоже нельзя.
  const visibleByPhone = (r: Row) => !phoneLike || canSeePhone(typeof r.broker === "string" ? r.broker : undefined, vis);

  const clientFilter: Filter = { fields: ["name", "address", "jk", "contract"], phoneFields: ["phone"] };
  const ownerFilter: Filter = { fields: ["name", "address"], phoneFields: ["phone"] };
  const dealFilter: Filter = {
    fields: ["name", "client", "contract", "number"],
    phoneFields: ["phone"],
    exact: numericId ? [{ field: "id", value: numericId }] : [],
  };

  const clientHit = (category: "arenda" | "prodaja", label: string) => (r: Row): SearchHit | null => {
    if (!visibleByPhone(r)) return null;
    return {
      kind: "Клиент",
      title: String(r.name || "—"),
      subtitle: [phoneOr(r.phone, r.broker), r.jk, r.address, r.contract ? "Договор " + r.contract : ""].filter(Boolean).join(" · ") + " · " + label,
      href: clientListLink(category, r.type, r.id as number),
    };
  };

  const ownerSources = [
    { table: "owners_kvartiry", cat: "kvartiry", label: "Квартиры", extra: ["jk"] },
    { table: "owners_pomescheniya", cat: "pomescheniya", label: "Коммерция", extra: [] as string[] },
    { table: "owners_doma", cat: "doma", label: "Дома", extra: [] as string[] },
    { table: "owners_zemlya", cat: "zemlya", label: "Участки", extra: [] as string[] },
  ];

  const dealSources = [
    { table: "deals_kvartiry", label: "Квартиры" },
    { table: "deals_pomescheniya", label: "Коммерческая недвижимость" },
    { table: "deals_zemlya", label: "Земельные участки" },
  ];

  const propFilter: Filter = {
    fields: ["title", "address", "complex_name", "contract_number"],
    exact: uuid ? [{ field: "id", value: uuid }] : [],
  };
  const krishaFilter: Filter = {
    fields: ["title", "address"],
    exact: numericId ? [{ field: "krisha_id", value: numericId }] : [],
  };

  // Всё параллельно: время ответа = самый медленный из запросов, а не их сумма.
  // Клиенты — service-клиент: колонка phone закрыта для authenticated (RLS v2),
  // маска/видимость решается выше.
  const [clientsA, clientsP, owners, deals, tasks, props, krisha] = await Promise.all([
    run(serviceClient, "clients_arenda", "id,name,phone,address,jk,contract,broker,type", buildOr(text, clientFilter, phoneLike, pattern), clientHit("arenda", "Аренда")),
    run(serviceClient, "clients_prodaja", "id,name,phone,address,jk,contract,broker,type", buildOr(text, clientFilter, phoneLike, pattern), clientHit("prodaja", "Покупка")),
    Promise.all(ownerSources.map(s =>
      run(supabase, s.table, "id,name,phone,address,status" + (s.extra.length ? "," + s.extra.join(",") : ""),
        buildOr(text, { ...ownerFilter, fields: [...ownerFilter.fields, ...s.extra] }, phoneLike, pattern),
        r => ({
          kind: "Собственник",
          title: String(r.name || "—"),
          subtitle: [r.phone, r.jk, r.address].filter(Boolean).join(" · ") + " · " + s.label,
          href: ownerListLink(s.cat, r.id as number),
        }))
    )).then(a => a.flat()),
    isAdmin
      ? Promise.all(dealSources.map(s =>
          run(supabase, s.table, "id,name,client,phone,amount,category,contract,number",
            buildOr(text, dealFilter, phoneLike, pattern),
            r => ({
              kind: "Сделка",
              title: String(r.name || r.client || "—"),
              subtitle: [
                "ID " + r.id,
                r.contract ? "Договор " + r.contract : "",
                r.phone, money(r.amount),
              ].filter(Boolean).join(" · ") + " · " + s.label,
              href: dealListLink(s.table.replace(/^deals_/, ""), r.category, r.id as number),
            }))
        )).then(a => a.flat())
      : Promise.resolve([] as SearchHit[]),
    run(supabase, "tasks", "id,title,client", buildOr(text, { fields: ["title", "client"] }, false, ""), r => ({
      kind: "Задача", title: String(r.title || "—"), subtitle: String(r.client || ""), href: taskListLink(r.id as number),
    })),
    run(supabase, "properties", "id,title,address,price,complex_name,contract_number", buildOr(text, propFilter, false, ""), r => ({
      kind: "Объект",
      title: String(r.title || r.address || "—"),
      subtitle: [r.complex_name, r.address, r.contract_number ? "Договор " + r.contract_number : "", money(r.price)].filter(Boolean).join(" · "),
      href: propertyListLink(String(r.id)),
    })),
    run(supabase, "objects", "krisha_id,title,address,price,deal_type", buildOr(text, krishaFilter, false, ""), r => ({
      kind: "Krisha",
      title: String(r.title || r.address || "Объявление"),
      subtitle: ["ID " + r.krisha_id, r.address, money(r.price), r.deal_type].filter(Boolean).join(" · "),
      href: "/dashboard/krisha?object=" + r.krisha_id,
    })),
  ]);

  // По несколько штук от каждого источника, чтобы один раздел не вытеснил остальные
  return NextResponse.json([...clientsA, ...clientsP, ...owners.slice(0, 8), ...deals.slice(0, 8), ...props, ...krisha, ...tasks]);
}
