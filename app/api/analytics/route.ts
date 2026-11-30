import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireManager } from "@/lib/route-auth";
import { normalizeDealCategory } from "@/lib/deal-types";
import { creditShares } from "@/lib/deal-split";

const TABLES = [
  { key: "kvartiry", table: "deals_kvartiry", label: "Квартиры" },
  { key: "pomescheniya", table: "deals_pomescheniya", label: "Помещения" },
  { key: "zemlya", table: "deals_zemlya", label: "Земля" },
] as const;

const LOST = "Отказ";
// Терминальный статус закрытой сделки — "Сделка".
// "Завершено" — legacy, оставлен для старых строк до миграции.
const CLOSED = ["Завершено", "Сделка"];

interface RawDeal {
  id: number;
  amount: number | string | null;
  commission: number | string | null;
  completed: string | null;
  category: string | null;
  date: string | null;
  created_at: string | null;
  broker: string | null;
  commission_split?: unknown;
}

// Доход агентства — комиссия брокера, а не сумма сделки.
function dealCommission(d: RawDeal): number {
  return toNumber(d.commission);
}

function toNumber(v: number | string | null | undefined): number {
  if (typeof v === "number") return isFinite(v) ? v : 0;
  // Запятая — десятичный разделитель ("1,5" раньше превращалось в 15), минус сохраняем
  const n = parseFloat(String(v ?? "").replace(/\s/g, "").replace(",", ".").replace(/[^\d.-]/g, ""));
  return isNaN(n) ? 0 : n;
}

// Все границы дней/месяцев считаем по Алма-Ате (UTC+5), а не по часовому поясу
// сервера: Vercel живёт в UTC, и без этого сделки с 00:00 до 05:00 первого числа
// попадали в предыдущий месяц, а границы «от–до» сдвигались на 5 часов.
const TZ_OFFSET_MS = 5 * 3600 * 1000;

// Date, у которого getUTC*() отдают календарные поля по Алма-Ате.
function almaty(ts: number): Date {
  return new Date(ts + TZ_OFFSET_MS);
}

function monthKeyTs(ts: number): string {
  const d = almaty(ts);
  return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0");
}

// Начало месяца (y, m0) по Алма-Ате в UTC-миллисекундах. m0 может выходить за 0..11.
function monthStartTs(y: number, m0: number): number {
  return Date.UTC(y, m0, 1) - TZ_OFFSET_MS;
}

type Bucket = { key: string; label: string; revenue: number; count: number };

function bucketAt(y: number, m0: number): Bucket {
  const d = new Date(Date.UTC(y, m0, 1));
  return {
    key: d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0"),
    label: d.toLocaleDateString("ru-RU", { month: "short", year: "2-digit", timeZone: "UTC" }),
    revenue: 0,
    count: 0,
  };
}

// Постраничная выборка: PostgREST отдаёт максимум 1000 строк за запрос,
// без этого аналитика молча считала только первую тысячу сделок таблицы.
async function fetchAllRows(
  supabase: Awaited<ReturnType<typeof createClient>>,
  table: string,
  columns: string
): Promise<{ data: RawDeal[] | null; error: { message: string } | null }> {
  const PAGE = 1000;
  const rows: RawDeal[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from(table)
      .select(columns)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) return { data: null, error };
    const chunk = (data || []) as unknown as RawDeal[];
    rows.push(...chunk);
    if (chunk.length < PAGE) break;
  }
  return { data: rows, error: null };
}

function median(sorted: number[]): number {
  if (sorted.length === 0) return 0;
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

// Произвольный период "от–до": фронт шлёт YYYY-MM-DD (DatePicker).
function parseBound(v: string, endOfDay: boolean): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (isNaN(t)) return null;
  return t - TZ_OFFSET_MS + (endOfDay ? 86399999 : 0);
}

// Помесячные корзины между двумя датами. Максимум 36 — берём ПОСЛЕДНИЕ 36 месяцев
// (раньше обрезались самые свежие, и график не доходил до текущего месяца).
function rangeBuckets(fromTs: number, toTs: number): Bucket[] {
  const a = almaty(fromTs);
  const b = almaty(toTs);
  const endIdx = b.getUTCFullYear() * 12 + b.getUTCMonth();
  const startIdx = Math.max(a.getUTCFullYear() * 12 + a.getUTCMonth(), endIdx - 35);
  const out: Bucket[] = [];
  for (let i = startIdx; i <= endIdx; i++) out.push(bucketAt(Math.floor(i / 12), i % 12));
  return out;
}

export async function GET(request: NextRequest) {
  const gate = await requireManager();
  if (gate.denied) return gate.denied;
  const { supabase } = gate;
  const monthsParam = request.nextUrl.searchParams.get("months") || "12";
  const categoryParam = request.nextUrl.searchParams.get("category") || "";
  const months = monthsParam === "all" ? null : Math.max(1, parseInt(monthsParam, 10) || 12);
  // Свой период имеет приоритет над пресетом months
  let fromTs = parseBound(request.nextUrl.searchParams.get("from") || "", false);
  let toTs = parseBound(request.nextUrl.searchParams.get("to") || "", true);
  if (fromTs !== null && toTs !== null && fromTs > toTs) {
    const tmp = fromTs;
    fromTs = toTs - 86399999;
    toTs = tmp + 86399999;
  }
  const useCustom = fromTs !== null || toTs !== null;

  const all: Array<RawDeal & { dealType: string; typeLabel: string }> = [];
  // Параллельно: таблицы независимы, последовательные await-ы утраивали латентность
  const perTable = await Promise.all(
    TABLES.map(async t => {
      // Колонки commission может не быть в старых БД — тогда откатываемся
      // на список без неё (комиссии посчитаются нулями, в логах будет warn).
      let { data, error } = await fetchAllRows(supabase, t.table, "id,amount,commission,commission_split,completed,category,date,created_at,broker");
      // Колонки commission_split (совместные сделки) может не быть, пока не выполнен supabase-deal-split.sql
      if (error && /commission_split/.test(error.message)) {
        console.warn(`[schema-drift] таблица "${t.table}": нет колонки commission_split, доли совместных сделок не учтены. Примените supabase-deal-split.sql.`);
        ({ data, error } = await fetchAllRows(supabase, t.table, "id,amount,commission,completed,category,date,created_at,broker"));
      }
      if (error && /commission/.test(error.message)) {
        console.warn(`[schema-drift] таблица "${t.table}": нет колонки commission, аналитика посчитает её нулём. Примените supabase-deals-complete-fields.sql.`);
        ({ data, error } = await fetchAllRows(supabase, t.table, "id,amount,completed,category,date,created_at,broker"));
      }
      if (error) throw new Error(error.message);
      return { t, rows: (data || []) as RawDeal[] };
    })
  ).catch((e: Error) => ({ error: e.message }));
  if ("error" in (perTable as object)) {
    return NextResponse.json({ error: (perTable as { error: string }).error }, { status: 500 });
  }
  for (const { t, rows } of perTable as Array<{ t: (typeof TABLES)[number]; rows: RawDeal[] }>) {
    for (const d of rows) {
      all.push({ ...d, dealType: t.key, typeLabel: t.label });
    }
  }

  const filtered = categoryParam
    ? all.filter(d => normalizeDealCategory(d.category) === normalizeDealCategory(categoryParam))
    : all;

  const now = new Date();
  const nowA = almaty(now.getTime());
  const startTs = !useCustom && months !== null
    ? monthStartTs(nowA.getUTCFullYear(), nowA.getUTCMonth() - (months - 1))
    : null;

  // Сделки без даты нельзя отнести к периоду: раньше они попадали в KPI любого
  // периода, но не на график, и суммы расходились. Без ограничения периода — оставляем.
  const hasBound = fromTs !== null || toTs !== null || startTs !== null;
  const inRange = filtered.filter(d => {
    const t = d.created_at ? new Date(d.created_at).getTime() : NaN;
    if (isNaN(t)) return !hasBound;
    if (fromTs !== null && t < fromTs) return false;
    if (toTs !== null && t > toTs) return false;
    if (startTs !== null && t < startTs) return false;
    return true;
  });

  const closed = inRange.filter(d => CLOSED.includes(d.completed || ""));
  const lost = inRange.filter(d => (d.completed || "") === LOST);

  // Потери на клиентах («Закрыт без сделки»): такие клиенты до сделок не
  // доходят, но для конверсии это отказы. Считаем в том же периоде/категории.
  // Ошибка чтения клиентских таблиц конверсию ронять не должна.
  let lostClients = 0;
  try {
    // clients_pokupka — мёртвая легаси-таблица, не опрашиваем (см. supabase-drop-clients-pokupka.sql)
    const clientTables = !categoryParam || normalizeDealCategory(categoryParam) === "arenda"
      ? ["clients_arenda"]
      : ["clients_prodaja"];
    if (!categoryParam) clientTables.push("clients_prodaja");
    const counts = await Promise.all(
      clientTables.map(async t => {
        let q = supabase.from(t).select("id", { count: "exact", head: true }).eq("completed", "Закрыт без сделки");
        if (fromTs !== null) q = q.gte("created_at", new Date(fromTs).toISOString());
        if (toTs !== null) q = q.lte("created_at", new Date(toTs).toISOString());
        if (startTs !== null) q = q.gte("created_at", new Date(startTs).toISOString());
        const { count, error } = await q;
        if (error) throw new Error(error.message);
        return count || 0;
      })
    );
    lostClients = counts.reduce((a, b) => a + b, 0);
  } catch (e) {
    console.warn("[analytics] не удалось посчитать потери клиентов:", e instanceof Error ? e.message : e);
  }

  const amounts = closed.map(d => dealCommission(d)).sort((a, b) => a - b);
  const revenue = amounts.reduce((a, b) => a + b, 0);
  const avg = closed.length ? revenue / closed.length : 0;
  const med = median(amounts);
  const total = inRange.length;
  const lostTotal = lost.length + lostClients;
  const winRate = closed.length + lostTotal > 0
    ? (closed.length / (closed.length + lostTotal)) * 100
    : 0;

  // Помесячная динамика комиссий (по created_at).
  // При своём периоде корзины строятся по нему, иначе — последние N месяцев.
  // «Всё время» и открытые периоды (только «от» / только «до») раньше рисовали
  // график на фиксированные 12 месяцев, хотя KPI считались по всему диапазону.
  let buckets: Bucket[];
  if (useCustom || months === null) {
    const nowTs = now.getTime();
    let rangeFrom = fromTs;
    if (rangeFrom === null) {
      // Начало графика — самая ранняя закрытая сделка в выборке
      let earliest = Infinity;
      for (const d of closed) {
        const t = d.created_at ? new Date(d.created_at).getTime() : NaN;
        if (!isNaN(t) && t < earliest) earliest = t;
      }
      rangeFrom = earliest === Infinity ? nowTs : earliest;
    }
    const rangeTo = toTs !== null ? toTs : nowTs;
    buckets = rangeBuckets(Math.min(rangeFrom, rangeTo), Math.max(rangeFrom, rangeTo));
  } else {
    buckets = [];
    for (let i = months - 1; i >= 0; i--) {
      buckets.push(bucketAt(nowA.getUTCFullYear(), nowA.getUTCMonth() - i));
    }
  }
  const byKey = new Map(buckets.map(b => [b.key, b]));
  for (const d of closed) {
    if (!d.created_at) continue;
    const ts = new Date(d.created_at).getTime();
    if (isNaN(ts)) continue;
    const b = byKey.get(monthKeyTs(ts));
    if (b) {
      b.revenue += dealCommission(d);
      b.count += 1;
    }
  }

  // Категория с нормализацией legacy (prodaja -> pokupka), пусто остаётся "—"
  const normCat = (d: RawDeal): string => (d.category ? normalizeDealCategory(d.category) : "—");

  // По категориям
  const catMap = new Map<string, { revenue: number; count: number }>();
  for (const d of closed) {
    const c = normCat(d);
    const cur = catMap.get(c) || { revenue: 0, count: 0 };
    cur.revenue += dealCommission(d);
    cur.count += 1;
    catMap.set(c, cur);
  }
  const byCategory = [...catMap.entries()].map(([category, v]) => ({ category, ...v }));

  // Аренда vs покупка по каждому брокеру (для селектора в карточке).
  // Сделки без брокера пропускаем — псевдо-брокера «Без брокера» нет.
  const brokerCatMap = new Map<string, Map<string, { revenue: number; count: number }>>();
  for (const d of closed) {
    const b = (d.broker || "").trim();
    if (!b) continue;
    const c = normCat(d);
    let inner = brokerCatMap.get(b);
    if (!inner) {
      inner = new Map();
      brokerCatMap.set(b, inner);
    }
    const cur = inner.get(c) || { revenue: 0, count: 0 };
    cur.revenue += dealCommission(d);
    cur.count += 1;
    inner.set(c, cur);
  }
  const byBrokerCategory = [...brokerCatMap.entries()]
    .map(([broker, inner]) => ({
      broker,
      rows: [...inner.entries()].map(([category, v]) => ({ category, ...v })),
      total: [...inner.values()].reduce((a, v) => a + v.revenue, 0),
    }))
    .sort((a, b) => b.total - a.total);

  // По типам объектов
  const typeMap = new Map<string, { revenue: number; count: number }>();
  for (const d of closed) {
    const cur = typeMap.get(d.typeLabel) || { revenue: 0, count: 0 };
    cur.revenue += dealCommission(d);
    cur.count += 1;
    typeMap.set(d.typeLabel, cur);
  }
  const byType = [...typeMap.entries()].map(([type, v]) => ({ type, ...v }));

  // Топ брокеров по закрытым комиссиям (без брокера — пропускаем)
  const brokerMap = new Map<string, { revenue: number; count: number }>();
  // Совместные сделки делятся по долям участников; обычные идут основному брокеру целиком
  for (const d of closed) {
    for (const share of creditShares(dealCommission(d), d.broker || "", d.commission_split)) {
      const cur = brokerMap.get(share.name) || { revenue: 0, count: 0 };
      cur.revenue += share.amount;
      cur.count += 1;
      brokerMap.set(share.name, cur);
    }
  }
  const topBrokers = [...brokerMap.entries()]
    .map(([broker, v]) => ({ broker, ...v }))
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 8);

  const rangeStart = fromTs ?? startTs;
  const { data: insights, error: insightsError } = await supabase.rpc("crm_insights", {
    p_from: rangeStart == null ? null : new Date(rangeStart).toISOString(),
    p_to: toTs == null ? null : new Date(toTs).toISOString(),
    p_category: categoryParam ? normalizeDealCategory(categoryParam) : null,
  });
  if (insightsError) console.error("[analytics] insights", insightsError.message);

  return NextResponse.json({
    kpi: {
      revenue,
      median: med,
      average: avg,
      closedCount: closed.length,
      totalCount: total,
      winRate: Math.round(winRate * 10) / 10,
      lostDeals: lost.length,
      lostClients,
    },
    monthly: buckets,
    byCategory,
    byBrokerCategory,
    byType,
    topBrokers,
    insights,
  });
}
