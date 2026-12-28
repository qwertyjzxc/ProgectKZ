import { NextRequest, NextResponse } from "next/server";
import { propertyDisplayTitle } from "@/lib/property-title";
import { requireUser } from "@/lib/route-auth";
import { clientListLink, ownerListLink, propertyListLink, dealListLink, taskListLink } from "@/lib/notify-links";
import type { SupabaseClient } from "@supabase/supabase-js";

export interface SearchHit {
  kind: string;
  title: string;
  subtitle: string;
  href: string;
  ref?: { source: "ours" | "krisha" | "owner" | "client" | "deal" | "task"; id: string; table: string };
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
  ctx: { db: SupabaseClient; signal: AbortSignal; scope: string; failed: Set<string> },
  table: string,
  cols: string,
  or: string,
  map: (row: Row) => SearchHit | null
): Promise<SearchHit[]> {
  const { db, scope, signal } = ctx;
  if (!or || (scope === "owners" && table !== "owners") ||
      (scope === "objects" && table !== "properties" && table !== "objects") ||
      (scope === "contexts" && table === "tasks")) return [];
  try {
    const isClient = table === "clients_arenda" || table === "clients_prodaja";
    const query = isClient
      ? db.rpc("crm_visible_clients", { p_table: table }).select(cols)
      : db.from(table).select(cols);
    const visible = table === "objects" ? query.not("is_active", "is", null) : query;
    const { data, error } = await visible.or(or).limit(PER_SOURCE * 2).abortSignal(signal);
    if (error || !data) throw error;
    const out: SearchHit[] = [];
    // Older versions of crm_visible_clients also return archived records.
    const candidates = data as unknown as Row[];
    let activeIds: Set<number> | undefined;
    if (isClient && candidates.length) {
      const active = await db.from(table).select("id").in("id", candidates.map(row => Number(row.id))).is("archived_at", null).abortSignal(signal);
      if (active.error) throw active.error;
      activeIds = new Set(active.data.map(row => Number(row.id)));
    }
    for (const r of candidates) {
      if (activeIds && !activeIds.has(Number(r.id))) continue;
      const h = map(r);
      if (h) out.push(h);
      if (out.length >= PER_SOURCE) break;
    }
    return out;
  } catch {
    ctx.failed.add(table);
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
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const ctx = {
    db: gate.supabase,
    signal: AbortSignal.any([request.signal, AbortSignal.timeout(10000)]),
    scope: request.nextUrl.searchParams.get("scope") || "",
    failed: new Set<string>(),
  };

  const digits = raw.replace(/\D/g, "");
  const phoneLike = /^[\d\s+\-]+$/.test(raw) && digits.length >= 4;
  const pattern = phoneLike ? phonePattern(digits) : "";
  const numericId = /^\d{1,12}$/.test(raw) ? raw : "";
  const uuid = UUID_RE.test(raw) ? raw.toLowerCase() : "";
  // для текстового поиска («Договор 0725» → «0725»); phoneLike/numericId/uuid считаются от исходной строки
  const text = stripContractPrefix(raw);

  const clientFilter: Filter = { fields: ["name", "address", "jk", "contract"], phoneFields: ["phone"] };
  const ownerFilter: Filter = { fields: ["name", "object_details->>address", "object_details->>jk"], phoneFields: ["phone"],
    exact: numericId ? [{ field: "id", value: numericId }] : [] };
  const ownerQuery = [
    buildOr(text, ownerFilter, phoneLike, pattern),
    ...["address", "jk"].map(field => `and(object_details->>${field}.is.null,legacy_data->>${field}.ilike.%${text}%)`),
  ].join(",");
  const dealFilter: Filter = {
    fields: ["name", "client", "contract", "number"],
    phoneFields: ["phone"],
    exact: numericId ? [{ field: "id", value: numericId }] : [],
  };

  const clientHit = (category: "arenda" | "prodaja", label: string) => (r: Row): SearchHit | null => {
    return {
      kind: "Клиент",
      title: String(r.name || "—"),
      subtitle: [r.phone, r.jk, r.address, r.contract ? "Договор " + r.contract : ""].filter(Boolean).join(" · ") + " · " + label,
      href: clientListLink(category, r.type, r.id as number),
      ref: { source: "client", id: String(r.id), table: "clients_" + category },
    };
  };

  const dealSources = [
    { table: "deals_kvartiry", label: "Квартиры" },
    { table: "deals_pomescheniya", label: "Коммерческая недвижимость" },
    { table: "deals_zemlya", label: "Земельные участки" },
  ];

  const propFilter: Filter = {
    fields: ["address", "complex_name", "district", "city", "property_type", "contract_number"],
    exact: uuid ? [{ field: "id", value: uuid }] : [],
  };
  const krishaFilter: Filter = {
    fields: ["address", "complex_name", "district", "prop_type"],
    exact: numericId ? [{ field: "krisha_id", value: numericId }] : [],
  };

  // Всё параллельно: время ответа = самый медленный из запросов, а не их сумма.
  const [clientsA, clientsP, owners, deals, tasks, props, krisha] = await Promise.all([
    run(ctx, "clients_arenda", "id,name,phone,address,jk,contract,broker,type", buildOr(text, clientFilter, phoneLike, pattern), clientHit("arenda", "Аренда")),
    run(ctx, "clients_prodaja", "id,name,phone,address,jk,contract,broker,type", buildOr(text, clientFilter, phoneLike, pattern), clientHit("prodaja", "Покупка")),
      run(ctx, "owners", "id,name,phone,legacy_data,object_details",
        ownerQuery,
        r => ({
          kind: "Собственник",
          title: String(r.name || "—"),
          subtitle: [r.phone,
            (r.object_details as Row | null)?.address ?? (r.legacy_data as Row | null)?.address,
            (r.object_details as Row | null)?.jk ?? (r.legacy_data as Row | null)?.jk,
          ].filter(Boolean).join(" · "),
          href: ownerListLink("owners", r.id as number),
          ref: { source: "owner", id: String(r.id), table: "owners" },
        })),
    Promise.all(dealSources.map(s =>
          run(ctx, s.table, "id,name,client,phone,amount,category,contract,number",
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
              ref: { source: "deal", id: String(r.id), table: s.table },
            }))
        )).then(a => a.flat()),
    run(ctx, "tasks", "id,title,client", buildOr(text, { fields: ["title", "client"] }, false, ""), r => ({
      kind: "Задача", title: String(r.title || "—"), subtitle: String(r.client || ""), href: taskListLink(r.id as number),
      ref: { source: "task", id: String(r.id), table: "tasks" },
    })),
    run(ctx, "properties", "id,property_type,address,district,city,rooms,area,area_unit,price,rental_price,deal_type,complex_name,contract_number", buildOr(text, propFilter, false, ""), r => ({
      kind: "Объект",
      title: propertyDisplayTitle(r),
      subtitle: [r.complex_name, r.address, r.contract_number ? "Договор " + r.contract_number : "", money(r.price), r.deal_type === "both" && r.rental_price ? "Аренда " + money(r.rental_price) + "/мес" : ""].filter(Boolean).join(" · "),
      href: propertyListLink(String(r.id)),
      ref: { source: "ours", id: String(r.id), table: "properties" },
    })),
    run(ctx, "objects", "krisha_id,prop_type,address,district,complex_name,rooms,area,price,deal_type", buildOr(text, krishaFilter, false, ""), r => ({
      kind: "Krisha",
      title: propertyDisplayTitle(r),
      subtitle: ["ID " + r.krisha_id, r.address, money(r.price), r.deal_type].filter(Boolean).join(" · "),
      href: "/dashboard/krisha?object=" + r.krisha_id,
      ref: { source: "krisha", id: String(r.krisha_id), table: "objects" },
    })),
  ]);

  // По несколько штук от каждого источника, чтобы один раздел не вытеснил остальные
  const hits = [...clientsA, ...clientsP, ...owners.slice(0, 8), ...deals.slice(0, 8), ...props, ...krisha, ...tasks];
  if (ctx.failed.size && !hits.length) {
    return NextResponse.json({ error: "Не удалось выполнить поиск" }, { status: 503 });
  }
  return NextResponse.json(hits, { headers: { "X-Search-Partial": ctx.failed.size ? "1" : "0" } });
}
