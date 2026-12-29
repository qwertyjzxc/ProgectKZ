import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { requireAdmin, requireManager } from "@/lib/route-auth";
import { reportSources, reportStatuses } from "@/lib/analytics-clients";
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
  expenses?: number | null;
  client_id?: number | null;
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
const monthFormatter = new Intl.DateTimeFormat("ru-RU", {
  month: "short", year: "2-digit", timeZone: "UTC",
});

type Bucket = { key: string; label: string; revenue: number; count: number };

function bucketAt(y: number, m0: number): Bucket {
  const d = new Date(Date.UTC(y, m0, 1));
  return {
    key: d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0"),
    label: monthFormatter.format(d),
    revenue: 0,
    count: 0,
  };
}

// Постраничная выборка: PostgREST отдаёт максимум 1000 строк за запрос,
// без этого аналитика молча считала только первую тысячу сделок таблицы.

type Client = Awaited<ReturnType<typeof createClient>>;

async function fetchAllRows<T>(
  supabase: Client, signal: AbortSignal, table: string, columns: string, optional: string[] = [],
  period?: { from: number | null; to: number | null }
): Promise<T[]> {
  const pageSize = 1000;
  const rows: T[] = [];
  const fields = columns.split(",");
  let total: number | null = null;
  while (true) {
    signal.throwIfAborted();
    const source = period ? "crm_report_" + table : table;
    const query = supabase.from(source).select(fields.join(","), rows.length ? {} : { count: "exact" });
    if (period?.from != null) query.gte("report_at", new Date(period.from).toISOString());
    if (period?.to != null) query.lt("report_at", new Date(period.to + 1).toISOString());
    query.abortSignal?.(signal);
    const { data, error, count } = await query.order("id", { ascending: true })
      .range(rows.length, rows.length + pageSize - 1);
    if (error) {
      if (period && !rows.length && ["42P01", "PGRST205"].includes(error.code)) {
        console.warn("[schema-drift]", source, error.message);
        period = undefined;
        continue;
      }
      const missing = optional.find(key => fields.includes(key) && error.message.includes(key));
      if (!missing || rows.length || !["42703", "PGRST204"].includes(error.code)) throw new Error(error.message);
      console.warn("[schema-drift]", table, missing, error.message);
      fields.splice(fields.indexOf(missing), 1);
      continue;
    }
    if (!data?.length) return rows;
    rows.push(...data as unknown as T[]);
    total ??= count;
    if (total !== null && rows.length >= total) return rows;
  }
}

interface Contact {
  id: number;
  date: string | null;
  created_at: string | null;
  type: string;
  archived_at?: string | null;
}

// Если версия crm_insights устарела, считаем конверсию по тем же связям, что и в отчёте v2.
async function fallbackConversion(supabase: Client, signal: AbortSignal, direction: string | null, from: number | null, to: number | null,
  closed: Array<RawDeal & { reportAt: number }>) {
  const latest = new Map<string, number>();
  for (const deal of closed) {
    if (!("client_id" in deal) || !("client_table" in deal)) return null;
    if (!deal.client_id || !deal.client_table) continue;
    const key = deal.client_table + ":" + deal.client_id;
    latest.set(key, Math.max(latest.get(key) ?? -Infinity, deal.reportAt));
  }
  const localDay = (ts: number) => analyticsAlmatyCalendar(ts).toISOString().slice(0, 10);
  const tables = ["clients_arenda", "clients_prodaja"].filter(table => !direction || dealReportingDirection(null, table) === direction);
  const types = new Set(["Квартира", "Квартиры", "Дом", "Дома", "Земля", "Помещение", "Помещения"]);
  const totals = { new: 0, converted: 0 };
  for (const table of tables) {
    const contacts = await fetchAllRows<Contact>(supabase, signal, table, "id,date,created_at,type,archived_at", ["archived_at"]);
    for (const contact of contacts) {
      if (contact.archived_at || !types.has(contact.type)) continue;
      const at = dealReportingTime(contact.date, contact.created_at);
      if (!Number.isFinite(at) || (from !== null && at < from) || (to !== null && at > to)) continue;
      totals.new++;
      const linked = latest.get(table + ":" + contact.id);
      if (linked !== undefined && localDay(linked) >= localDay(at)) totals.converted++;
    }
  }
  return totals;
}

// Категория с нормализацией legacy (prodaja -> pokupka), пусто остаётся "—"
const normCat = (d: RawDeal): string => dealReportingDirection(d.category, d.client_table) ?? "—";

// В актуальном отчёте доли участников и исторические имена уже рассчитаны на сервере БД.
function fallbackBrokerBreakdown(closed: RawDeal[]) {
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
  return [...brokerCategories.entries()]
    .map(([broker, categories]) => {
      const rows = [...categories].map(([category, values]) => ({ category, ...values }));
      return {
        brokerKey: broker, broker, rows,
        revenue: rows.reduce((total, row) => total + row.revenue, 0),
        count: rows.reduce((total, row) => total + row.count, 0),
      };
    })
    .sort((a, b) => b.revenue - a.revenue);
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

function monthlySeries(rows: Bucket[], from: number | null, to: number | null, now: number) {
  const series = new Map(rows.map(row => [row.key, row]));
  const first = rows[0]?.key;
  const last = rows.at(-1)?.key;
  const start = from ?? (first ? analyticsDayBound(first + "-01") : null) ?? to ?? now;
  const end = to ?? Math.max(start, now, last ? analyticsDayBound(last + "-01") ?? 0 : 0);
  return rangeBuckets(start, Math.max(start, end)).map(bucket => {
    const row = series.get(bucket.key);
    return row ? { ...bucket, revenue: row.revenue, count: row.count } : bucket;
  });
}

function topParticipants(rows: ReturnType<typeof fallbackBrokerBreakdown>) {
  return rows.filter(broker => broker.brokerKey !== "unassigned").slice(0, 8)
    .map(({ brokerKey, broker, revenue, count }) => ({ brokerKey, broker, revenue, count }));
}

export async function GET(request: NextRequest) {
  const employee = request.nextUrl.searchParams.get("employee");
  const gate = employee === null ? await requireManager() : await requireAdmin();
  if (gate.denied) return gate.denied;
  if (employee !== null && (!/^[1-9]\d*$/.test(employee) || !Number.isSafeInteger(Number(employee)))) {
    return NextResponse.json({ error: "Выберите сотрудника" }, { status: 400 });
  }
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
  if ((fromDay && fromTs === null) || (toDay && toTs === null)) {
    return NextResponse.json({ error: "Некорректная дата" }, { status: 400 });
  }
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
  const reportArgs = {
    p_from: rangeStart == null ? null : new Date(rangeStart).toISOString(),
    p_to: endTs == null ? null : new Date(endTs).toISOString(),
    p_category: direction,
  };
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(12000)]);
  if (employee !== null) {
    // Fail closed on missing migrations. Never put agency totals under a staff member's name.
    const { data: report, error } = await supabase.rpc("crm_employee_insights", {
      ...reportArgs, p_employee: Number(employee),
    }).abortSignal(signal);
    if (request.signal.aborted) return new NextResponse(null, { status: 499 });
    if (error?.code === "42501") return NextResponse.json({ error: "Нет доступа" }, { status: 403 });
    if (error?.code === "PT404") return NextResponse.json({ error: "Сотрудник недоступен" }, { status: 404 });
    if (error || report?.employeeId !== Number(employee) || !report.insights?.clients ||
        !Array.isArray(report.monthly) || !report.kpi) {
      if (error) console.error("[analytics] employee report", error.code);
      return NextResponse.json({ error: "Отчёт сотрудника временно недоступен" }, { status: 503 });
    }
    const monthly = monthlySeries(report.monthly, rangeStart, endTs, now.getTime());
    const { insights } = report;
    return NextResponse.json({
      employeeId: report.employeeId,
      kpi: report.kpi, monthly, byCategory: report.byCategory, byType: report.byType,
      byBrokerCategory: [], topBrokers: [], finance: report.finance ?? null,
      conversion: insights.clients,
      insights: { ...insights, finance: report.finance ?? null, sources: reportSources(insights.sources), funnel: reportStatuses(insights.funnel) },
    }, { headers: { "Cache-Control": "private, no-store" } });
  }
  const insightResult = await supabase.rpc("crm_insights", reportArgs).abortSignal(signal);
  if (request.signal.aborted) return new NextResponse(null, { status: 499 });
  if (signal.aborted) return NextResponse.json({ error: "Превышено время ожидания аналитики" }, { status: 504 });
  const result = insightResult.data;
  if (result?.summary?.kpi && Array.isArray(result.summary.monthly) && result.clients &&
      Array.isArray(result.brokerBreakdown)) {
    const { summary, brokerBreakdown, ...reports } = result;
    return NextResponse.json({
      ...summary, monthly: monthlySeries(summary.monthly, rangeStart, endTs, now.getTime()),
      conversion: reports.clients, finance: reports.finance,
      byBrokerCategory: brokerBreakdown, topBrokers: topParticipants(brokerBreakdown),
      insights: { ...reports, sources: reportSources(reports.sources), funnel: reportStatuses(reports.funnel) },
    }, { headers: { "Cache-Control": "private, no-store" } });
  }
  // Old installations do not yet include KPI and chart series in crm_insights.
  const all: Array<RawDeal & { typeLabel: string; reportAt: number }> = [];
  // Параллельно: таблицы независимы, последовательные await-ы утраивали латентность
  const perTable = await Promise.all(
    TABLES.map(async t => ({
      t,
      rows: await fetchAllRows<RawDeal>(supabase, signal, t.table,
        "id,amount,commission,expenses,commission_split,completed,category,client_table,client_id,completion_date,created_at,broker,type",
        ["expenses", "commission_split", "client_table", "client_id", "completion_date", "type"],
        rangeStart == null && endTs == null ? undefined : { from: rangeStart, to: endTs })
    }))
  ).catch((e: Error) => ({ error: e.message }));
  if (request.signal.aborted) return new NextResponse(null, { status: 499 });
  if (signal.aborted) return NextResponse.json({ error: "Превышено время ожидания аналитики" }, { status: 504 });
  if ("error" in perTable) {
    console.error("[analytics] deals", perTable.error);
    return NextResponse.json({ error: "Не удалось загрузить журнал сделок" }, { status: 500 });
  }
  for (const { t, rows } of perTable) {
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
      rangeFrom = earliest === Infinity ? (endTs ?? nowTs) : earliest;
    }
    const rangeTo = endTs ?? closed.reduce((latest, d) => Number.isFinite(d.reportAt) ? Math.max(latest, d.reportAt) : latest, nowTs);
    buckets = rangeBuckets(rangeFrom, Math.max(rangeFrom, rangeTo));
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

  const { data: rawInsights, error: insightsError } = insightResult;
  if (insightsError) console.error("[analytics] insights", insightsError.message);
  const insights = rawInsights?.reportVersion === 2 && rawInsights.clients && rawInsights.rentals &&
    rawInsights.tasks && rawInsights.viewings && rawInsights.priceChanges &&
    ["staff", "sources", "funnel", "propertySources", "propertyTypes", "districts", "workload", "reasons"]
      .every(key => Array.isArray(rawInsights[key])) ? rawInsights : null;
  const conversion = insights?.clients ?? await fallbackConversion(supabase, signal, direction, rangeStart, endTs, closed)
    .catch(error => {
      if (!request.signal.aborted) console.error("[analytics] clients", error);
      return null;
    });
  if (request.signal.aborted) return new NextResponse(null, { status: 499 });
  const tracked = closed.filter(deal => deal.expenses != null);
  const expenses = tracked.reduce((sum, deal) => sum + toNumber(deal.expenses), 0);
  const finance = {
    turnover: closed.reduce((sum, deal) => sum + toNumber(deal.amount), 0),
    commission: revenue,
    deals: closed.length,
    withExpenses: tracked.length,
    expenses: tracked.length ? expenses : null,
    profit: tracked.length ? tracked.reduce((sum, deal) => sum + dealCommission(deal), 0) - expenses : null,
  };
  const brokerBreakdown: ReturnType<typeof fallbackBrokerBreakdown> = insights && Array.isArray(insights.brokerBreakdown) && (insights.brokerBreakdown.length || !closed.length)
    ? rawInsights.brokerBreakdown
    : fallbackBrokerBreakdown(closed);
  const topBrokers = topParticipants(brokerBreakdown);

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
    conversion,
    finance,
    insights: insights ? {
      ...insights, finance,
      sources: reportSources(insights.sources),
      funnel: reportStatuses(insights.funnel),
    } : null,
  });
}
