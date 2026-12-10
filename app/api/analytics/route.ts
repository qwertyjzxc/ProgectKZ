import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireManager } from "@/lib/route-auth";
import { isClosedDeal } from "@/lib/deal-types";
import { creditShares } from "@/lib/deal-split";
import { analyticsAlmatyCalendar, analyticsDayBound, dealReportingDirection, dealReportingTime } from "@/lib/analytics-date";

const TABLES = [
  { key: "kvartiry", table: "deals_kvartiry", label: "Квартиры" },
  { key: "pomescheniya", table: "deals_pomescheniya", label: "Помещения" },
  { key: "zemlya", table: "deals_zemlya", label: "Тип не указан" },
] as const;

interface RawDeal {
  id: number;
  amount: number | string | null;
  commission: number | string | null;
  completed: string | null;
  category: string | null;
  client_table?: string | null;
  completion_date?: string | null;
  type?: string | null;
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

function monthKeyTs(ts: number): string {
  const d = analyticsAlmatyCalendar(ts);
  return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0");
}

// Начало месяца (y, m0) по Алма-Ате в UTC-миллисекундах. m0 может выходить за 0..11.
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
      .select(columns + ",type")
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

// Корзины покрывают тот же период, что и итоговые показатели.
function rangeBuckets(fromTs: number, toTs: number): Bucket[] {
  const a = analyticsAlmatyCalendar(fromTs);
  const b = analyticsAlmatyCalendar(toTs);
  const endIdx = b.getUTCFullYear() * 12 + b.getUTCMonth();
  const startIdx = a.getUTCFullYear() * 12 + a.getUTCMonth();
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
  const direction = dealReportingDirection(categoryParam, null);
  if (categoryParam && !direction) return NextResponse.json({ error: "Некорректное направление" }, { status: 400 });
  const months = monthsParam === "all" ? null : Math.min(120, Math.max(1, parseInt(monthsParam, 10) || 12));
  // Свой период имеет приоритет над пресетом months
  const fromDay = request.nextUrl.searchParams.get("from") || "";
  const toDay = request.nextUrl.searchParams.get("to") || "";
  let fromTs = analyticsDayBound(fromDay);
  let toTs = analyticsDayBound(toDay, true);
  if (fromTs !== null && toTs !== null && fromTs > toTs) {
    fromTs = analyticsDayBound(toDay);
    toTs = analyticsDayBound(fromDay, true);
  }
  const useCustom = fromTs !== null || toTs !== null;
  const now = new Date();
  const nowA = analyticsAlmatyCalendar(now.getTime());
  const startTs = !useCustom && months !== null
    ? analyticsDayBound(bucketAt(nowA.getUTCFullYear(), nowA.getUTCMonth() - (months - 1)).key + "-01")
    : null;
  const endTs = toTs ?? (months !== null || fromTs !== null ? now.getTime() : null);
  const rangeStart = fromTs ?? startTs;
  const insightsRequest = supabase.rpc("crm_insights", {
    p_from: rangeStart == null ? null : new Date(rangeStart).toISOString(),
    p_to: endTs == null ? null : new Date(endTs).toISOString(),
    p_category: direction,
  });

  const all: Array<RawDeal & { typeLabel: string; reportAt: number }> = [];
  // Параллельно: таблицы независимы, последовательные await-ы утраивали латентность
  const [perTable, insightResult] = await Promise.all([Promise.all(
    TABLES.map(async t => {
      // Колонки commission может не быть в старых БД — тогда откатываемся
      // на список без неё (комиссии посчитаются нулями, в логах будет warn).
      let { data, error } = await fetchAllRows(supabase, t.table, "id,amount,commission,commission_split,completed,category,client_table,completion_date,created_at,broker");
      if (error && /client_table/.test(error.message)) {
        console.warn(`[schema-drift] ${t.table}: нет client_table, направление определяется по журналу сделок`);
        ({ data, error } = await fetchAllRows(supabase, t.table, "id,amount,commission,commission_split,completed,category,completion_date,created_at,broker"));
      }
      if (error && /completion_date/.test(error.message)) {
        console.warn(`[schema-drift] ${t.table}: нет completion_date, применяется дата создания сделки`);
        ({ data, error } = await fetchAllRows(supabase, t.table, "id,amount,commission,commission_split,completed,category,created_at,broker"));
      }
      // Колонки commission_split (совместные сделки) может не быть, пока не выполнен supabase-crm-upgrade.sql
      if (error && /commission_split/.test(error.message)) {
        console.warn(`[schema-drift] таблица "${t.table}": нет колонки commission_split, доли совместных сделок не учтены. Примените supabase-crm-upgrade.sql.`);
        ({ data, error } = await fetchAllRows(supabase, t.table, "id,amount,commission,completed,category,completion_date,created_at,broker"));
        if (error && /completion_date/.test(error.message)) {
          ({ data, error } = await fetchAllRows(supabase, t.table, "id,amount,commission,completed,category,created_at,broker"));
        }
      }
      if (error && /commission/.test(error.message)) {
        console.warn(`[schema-drift] таблица "${t.table}": нет колонки commission, аналитика посчитает её нулём. Примените supabase-full-schema.sql.`);
        ({ data, error } = await fetchAllRows(supabase, t.table, "id,amount,completed,category,completion_date,created_at,broker"));
        if (error && /completion_date/.test(error.message)) {
          ({ data, error } = await fetchAllRows(supabase, t.table, "id,amount,completed,category,created_at,broker"));
        }
      }
      if (error) throw new Error(error.message);
      return { t, rows: (data || []) as RawDeal[] };
    })
  ).catch((e: Error) => ({ error: e.message })), insightsRequest]);
  if ("error" in (perTable as object)) {
    return NextResponse.json({ error: (perTable as { error: string }).error }, { status: 500 });
  }
  for (const { t, rows } of perTable as Array<{ t: (typeof TABLES)[number]; rows: RawDeal[] }>) {
    for (const d of rows) {
      const type = d.type?.trim();
      const typeLabel = t.key === "zemlya"
        ? type === "Дом" || type === "Дома" ? "Дома"
          : type === "Участок" || type === "Земля" || type === "Земельный участок" ? "Участки" : t.label
        : t.label;
      all.push({ ...d, typeLabel, reportAt: dealReportingTime(d.completion_date, d.created_at) });
    }
  }

  const filtered = direction
    ? all.filter(d => dealReportingDirection(d.category, d.client_table) === direction)
    : all;

  // Сделки без обеих пригодных дат нельзя отнести к месяцу.
  const inRange = filtered.filter(d => {
    const t = d.reportAt;
    if (!Number.isFinite(t)) return false;
    if (fromTs !== null && t < fromTs) return false;
    if (endTs !== null && t > endTs) return false;
    if (startTs !== null && t < startTs) return false;
    return true;
  });

  const closed = inRange.filter(d => isClosedDeal(d.completed));

  const amounts = closed.map(d => dealCommission(d)).sort((a, b) => a - b);
  const revenue = amounts.reduce((a, b) => a + b, 0);
  const avg = closed.length ? revenue / closed.length : 0;
  const med = median(amounts);
  const total = inRange.length;

  // Помесячная динамика комиссий по дате завершения сделки.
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
        const t = d.reportAt;
        if (!isNaN(t) && t < earliest) earliest = t;
      }
      rangeFrom = earliest === Infinity ? nowTs : earliest;
    }
    const rangeTo = endTs ?? closed.reduce((latest, d) => Number.isFinite(d.reportAt) ? Math.max(latest, d.reportAt) : latest, nowTs);
    buckets = rangeBuckets(Math.min(rangeFrom, rangeTo), Math.max(rangeFrom, rangeTo));
  } else {
    buckets = [];
    for (let i = months - 1; i >= 0; i--) {
      buckets.push(bucketAt(nowA.getUTCFullYear(), nowA.getUTCMonth() - i));
    }
  }
  const byKey = new Map(buckets.map(b => [b.key, b]));
  for (const d of closed) {
    const ts = d.reportAt;
    if (isNaN(ts)) continue;
    const b = byKey.get(monthKeyTs(ts));
    if (b) {
      b.revenue += dealCommission(d);
      b.count += 1;
    }
  }

  // Категория с нормализацией legacy (prodaja -> pokupka), пусто остаётся "—"
  const normCat = (d: RawDeal): string => dealReportingDirection(d.category, d.client_table) ?? "—";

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

  // По типам объектов
  const typeMap = new Map<string, { revenue: number; count: number }>();
  for (const d of closed) {
    const cur = typeMap.get(d.typeLabel) || { revenue: 0, count: 0 };
    cur.revenue += dealCommission(d);
    cur.count += 1;
    typeMap.set(d.typeLabel, cur);
  }
  const byType = [...typeMap.entries()].map(([type, v]) => ({ type, ...v }));

  const brokerCategories = new Map<string, Map<string, { revenue: number; count: number }>>();
  for (const deal of closed) {
    const category = normCat(deal);
    for (const share of creditShares(dealCommission(deal), deal.broker || "", deal.commission_split)) {
      const categories = brokerCategories.get(share.name) ?? new Map<string, { revenue: number; count: number }>();
      const current = categories.get(category) ?? { revenue: 0, count: 0 };
      current.revenue += share.amount;
      current.count += 1;
      categories.set(category, current);
      brokerCategories.set(share.name, categories);
    }
  }
  const byBrokerCategory = [...brokerCategories.entries()]
    .map(([broker, categories]) => {
      const rows = [...categories].map(([category, values]) => ({ category, ...values }));
      return {
        brokerKey: broker, broker, rows,
        revenue: rows.reduce((total, row) => total + row.revenue, 0),
        count: rows.reduce((total, row) => total + row.count, 0),
      };
    })
    .sort((a, b) => b.revenue - a.revenue);
  const { data: rawInsights, error: insightsError } = insightResult;
  if (insightsError) console.error("[analytics] insights", insightsError.message);
  const insights = rawInsights?.reportVersion === 2 ? rawInsights : null;
  const brokerBreakdown: typeof byBrokerCategory = Array.isArray(rawInsights?.brokerBreakdown)
    ? rawInsights.brokerBreakdown
    : byBrokerCategory;
  const topBrokers = brokerBreakdown.filter(broker => broker.brokerKey !== "unassigned").slice(0, 8)
    .map(({ brokerKey, broker, revenue, count }) => ({ brokerKey, broker, revenue, count }));

  return NextResponse.json({
    kpi: {
      revenue,
      median: med,
      average: avg,
      closedCount: closed.length,
      totalCount: total,
    },
    monthly: buckets,
    byCategory,
    byBrokerCategory: brokerBreakdown,
    byType,
    topBrokers,
    insights,
  });
}
