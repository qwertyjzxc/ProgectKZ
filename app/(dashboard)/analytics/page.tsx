"use client";

import { ReportSkeleton } from "@/components/ui/report-skeleton";

import { Select, SelectOption } from "@/components/ui/select";
import { useState, useEffect, Suspense } from "react";
import { useRouter } from "next/navigation";
import {
  Wallet, Scale, Calculator, CheckCircle2,
  Percent, Briefcase, Users,
} from "lucide-react";
import { RevenueChart, Donut, type MonthPoint } from "@/components/AnalyticsCharts";
import { orderedDays } from "@/lib/analytics-date";
import { formatMoney } from "@/lib/format";
import { useProfile } from "@/lib/profile-context";
import DatePicker from "@/components/DatePicker";
import CrmInsights, { FinanceReport, type CrmInsightsData } from "@/components/CrmInsights";

type MonthsKey = "1" | "3" | "6" | "12" | "all";

interface AnalyticsData {
  insights: CrmInsightsData | null;
  conversion: { new: number; converted: number } | null;
  finance: CrmInsightsData["finance"];
  kpi: {
    revenue: number;
    median: number;
    average: number;
    closedCount: number;
    totalCount: number;
  };
  monthly: MonthPoint[];
  byCategory: Array<{ category: string; revenue: number; count: number }>;
  byBrokerCategory: Array<{ brokerKey: string; broker: string; rows: Array<{ category: string; revenue: number; count: number }> }>;
  byType: Array<{ type: string; revenue: number; count: number }>;
  topBrokers: Array<{ brokerKey: string; broker: string; revenue: number; count: number }>;
}

const PERIODS: Array<{ key: MonthsKey; label: string }> = [
  { key: "1", label: "1 мес" },
  { key: "3", label: "3 мес" },
  { key: "6", label: "6 мес" },
  { key: "12", label: "Год" },
  { key: "all", label: "Всё время" },
];

const CATEGORIES = [
  { id: "", label: "Все категории" },
  { id: "arenda", label: "Аренда" },
  { id: "pokupka", label: "Покупка" },
];

const CATEGORY_LABELS: Record<string, string> = { arenda: "Аренда", pokupka: "Покупка" };

function KpiCard({ icon: Icon, label, value, hint }: {
  icon: React.ComponentType<{ className?: string }>;
  label: string;
  value: string;
  hint?: string;
}) {
  return (
    <div className="crm-panel min-w-0 p-4 sm:p-5">
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Icon className="w-4 h-4 text-primary" />
        {label}
      </div>
      <p className="text-xl break-words font-bold text-foreground mt-1.5">{value}</p>
      {hint && <p className="text-xs text-muted-foreground mt-1">{hint}</p>}
    </div>
  );
}

function Card({ icon: Icon, title, subtitle, children }: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="crm-panel min-w-0 p-4 sm:p-5">
      <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
        <Icon className="w-5 h-5 text-primary" />{title}
      </h2>
      <p className="text-sm text-muted-foreground mt-0.5 mb-4">{subtitle}</p>
      {children}
    </div>
  );
}

function AnalyticsContent() {
  const router = useRouter();
  const { currentProfile, loading: profileLoading } = useProfile();
  const canView = currentProfile?.role === "admin" || currentProfile?.role === "manager";

  useEffect(() => {
    if (currentProfile && !["admin", "manager"].includes(currentProfile.role)) router.replace("/overview");
  }, [currentProfile, router]);

  const [months, setMonths] = useState<MonthsKey>("12");
  const [category, setCategory] = useState("");
  const [catBroker, setCatBroker] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [reloadKey, setReloadKey] = useState(0);
  const customRange = dateFrom !== "" || dateTo !== "";
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const selectedBroker = data?.byBrokerCategory.find(broker => broker.brokerKey === catBroker);

  useEffect(() => {
    if (profileLoading || !canView) return;
    const controller = new AbortController();
    fetch(`/api/analytics?months=${months}&category=${category}&from=${dateFrom}&to=${dateTo}`, { signal: controller.signal })
      .then(async (res) => {
        const json = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok) throw new Error(json.error || "Ошибка загрузки");
        setData(json);
        setError("");
        setLoading(false);
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setError(e instanceof Error ? e.message : "Ошибка загрузки");
        setLoading(false);
      });
    return () => controller.abort();
  }, [months, category, dateFrom, dateTo, reloadKey, profileLoading, canView]);

  // setLoading(true) вызываем только если состояние реально изменится: эффект
  // перезапускается лишь при смене зависимостей, и клик по уже выбранному
  // периоду/категории раньше оставлял «Загрузка аналитики…» навсегда.
  const pickPeriod = (key: MonthsKey) => {
    if (key === months && !customRange) return;
    setMonths(key);
    // Пресет сбрасывает свой период
    setDateFrom("");
    setDateTo("");
    setLoading(true);
  };

  const pickDate = (which: "from" | "to", v: string) => {
    if (v === (which === "from" ? dateFrom : dateTo)) return;
    const [from, to] = orderedDays(which === "from" ? v : dateFrom, which === "to" ? v : dateTo);
    setDateFrom(from);
    setDateTo(to);
    setLoading(true);
  };

  const clearRange = () => {
    if (!customRange) return;
    setDateFrom("");
    setDateTo("");
    setLoading(true);
  };

  const pickCategory = (id: string) => {
    if (id === category) return;
    setCategory(id);
    setLoading(true);
  };

  const retry = () => {
    setError("");
    setLoading(true);
    setReloadKey(k => k + 1);
  };

  if (!profileLoading && !canView) return currentProfile ? null : <p role="alert">Нет доступа к аналитике</p>;

  return (
    <div className="space-y-5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-foreground">
            Аналитика продаж
          </h1>
          <p className="text-sm text-muted-foreground mt-1">Медиана и средняя комиссия, доход и структура продаж</p>
        </div>
        <div className="crm-toolbar w-full min-w-0">
          <div className="flex flex-wrap gap-1 p-1 bg-muted/60 rounded-lg">
            {PERIODS.map(p => (
              <button
                key={p.key}
                type="button"
                onClick={() => pickPeriod(p.key)}
                aria-pressed={!customRange && months === p.key}
                className={
                  "px-3.5 py-1.5 rounded-md text-sm font-medium transition-colors " +
                  (!customRange && months === p.key ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")
                }>
                {p.label}
              </button>
            ))}
          </div>
          <div className={"flex flex-wrap gap-1 p-1 bg-muted/60 rounded-lg items-center " + (customRange ? "ring-2 ring-blue-500" : "")}>
            <div className="w-36 max-w-full"><DatePicker value={dateFrom} onChange={v => pickDate("from", v)} placeholder="От" /></div>
            <span className="text-muted-foreground text-sm px-0.5">–</span>
            <div className="w-36 max-w-full"><DatePicker value={dateTo} onChange={v => pickDate("to", v)} placeholder="До" /></div>
            {customRange && (
              <button
                type="button"
                onClick={clearRange}
                title="Сбросить период"
                className="px-2 py-1.5 text-sm text-muted-foreground hover:text-red-500">
                ✕
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1 p-1 bg-muted/60 rounded-lg">
            {CATEGORIES.map(c => (
              <button
                key={c.id}
                type="button"
                onClick={() => pickCategory(c.id)}
                aria-pressed={category === c.id}
                className={
                  "px-3.5 py-1.5 rounded-md text-sm font-medium transition-colors " +
                  (category === c.id ? "bg-primary text-primary-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")
                }>
                {c.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {loading ? (
        <ReportSkeleton analytics />
      ) : error || !data ? (
        <div className="crm-panel p-8 text-center">
          <p className="text-sm text-red-600">{error || "Нет данных"}</p>
          <button
            type="button"
            onClick={retry}
            className="mt-3 px-4 py-2 text-sm font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700">
            Повторить
          </button>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-5 gap-4">
            <KpiCard icon={Wallet} label="Комиссия" value={formatMoney(data.kpi.revenue)} hint={`${data.kpi.closedCount} оформленных сделок`} />
            <KpiCard icon={Scale} label="Медиана комиссии" value={data.kpi.closedCount ? formatMoney(data.kpi.median) : "—"} hint="типичная комиссия без выбросов" />
            <KpiCard icon={Calculator} label="Средняя комиссия" value={data.kpi.closedCount ? formatMoney(data.kpi.average) : "—"} hint="на оформленную сделку" />
            <KpiCard icon={CheckCircle2} label="Оформлено сделок" value={String(data.kpi.closedCount)} hint={`Записей в журнале за период · ${data.kpi.totalCount}`} />
            <KpiCard icon={Percent} label="Конверсия новых обращений"
              value={data.conversion?.new ? Math.round(data.conversion.converted / data.conversion.new * 1000) / 10 + " %" : "—"}
              hint={data.conversion ? `${data.conversion.converted} из ${data.conversion.new} новых клиентов со связанной сделкой за период` : undefined} />
          </div>

          <Card icon={Wallet} title="Динамика комиссий" subtitle="Оформленные сделки по месяцам · комиссия в тенге">
            <RevenueChart points={data.monthly} />
          </Card>
          {data.insights ? <CrmInsights data={data.insights} showRentals={category !== "pokupka"} /> :
            <div role="status" className="crm-panel flex flex-wrap items-center justify-between gap-2 p-3 text-sm text-muted-foreground">
              <span>Не удалось получить дополнительные отчёты CRM.</span>
              <button type="button" className="font-medium text-primary" onClick={retry}>Повторить</button>
            </div>}
          <FinanceReport finance={data.finance} />

          <div className="grid grid-cols-1 items-start xl:grid-cols-2 gap-4">
            <Card icon={Briefcase} title="Структура по типам" subtitle="Комиссия по типу недвижимости в оформленных сделках">
              <Donut items={data.byType} valueKey="revenue" />
            </Card>
            <Card icon={Calculator} title="Аренда и покупка" subtitle="Оформленные сделки по категориям">
              {data.byBrokerCategory.length > 0 && (
                <div className="mb-3">
                  <Select
                    value={selectedBroker?.brokerKey ?? ""}
                    onChange={setCatBroker}
                    aria-label="Брокер"
                  >
                    <SelectOption value="">Все брокеры</SelectOption>
                    {data.byBrokerCategory.map(b => (
                      <SelectOption key={b.brokerKey} value={b.brokerKey}>{b.broker}</SelectOption>
                    ))}
                  </Select>
                </div>
              )}
              {(() => {
                const rows = selectedBroker?.rows ?? data.byCategory;
                if (rows.length === 0) return <p className="text-sm text-muted-foreground">Нет оформленных сделок за период</p>;
                return (
                  <div className="space-y-4">
                    {rows.map(c => (
                      <div key={c.category} className="flex items-center justify-between text-sm border rounded-lg px-4 py-3">
                        <div>
                          <p className="font-medium text-foreground">{CATEGORY_LABELS[c.category] || c.category}</p>
                          <p className="text-xs text-muted-foreground">{c.count} оформлено</p>
                        </div>
                        <div className="text-right">
                          <p className="font-bold text-foreground">{formatMoney(c.revenue)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                );
              })()}
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-4">
            <Card icon={Users} title="Топ брокеров" subtitle="По комиссиям за период">
              {data.topBrokers.length === 0 ? (
                <p className="text-sm text-muted-foreground">Нет оформленных сделок за период</p>
              ) : (
                <div className="space-y-2">
                  {data.topBrokers.map((b, i) => (
                    <div key={b.brokerKey} className="flex items-center gap-3 text-sm">
                      <span className="w-6 h-6 rounded-full bg-blue-50 text-blue-700 text-xs font-bold flex items-center justify-center shrink-0">{i + 1}</span>
                      <span className="text-foreground font-medium flex-1 truncate">{b.broker}</span>
                      <span className="text-muted-foreground">{b.count}</span>
                      <span className="text-foreground font-semibold w-32 text-right">{formatMoney(b.revenue)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </>
      )}
    </div>
  );
}

export default function AnalyticsPage() {
  return (
    <Suspense>
      <AnalyticsContent />
    </Suspense>
  );
}
