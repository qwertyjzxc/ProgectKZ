import { DataTable, TableFrame } from "@/components/ui/data-table";
import { formatMoney } from "@/lib/format";

interface Count { label: string; count: number; overdue?: number }
export interface CrmInsightsData {
  clients: { new: number; active: number; converted: number; withoutLinkedDeal: number; unclassified: number };
  sources: Count[];
  funnel: Count[];
  properties: number;
  propertySources: Count[];
  propertyTypes: Count[];
  districts: Count[];
  rentals: { active: number; scheduled: number; ended: number; undated: number };
  priceChanges: { raised: number; lowered: number };
  tasks: { done: number; overdue: number; hours: number | null };
  workload: Count[];
  staff: Array<{ id: string | number; label: string; clients: number; viewings: number; deals: number; commission: number; overdue: number }>;
  viewings: { sent: number; viewed: number; rejected: number };
  undatedRejections?: number;
  reasons: Count[];
  finance: { turnover: number; commission: number; deals: number; withExpenses: number; expenses: number | null; profit: number | null };
}

function SourceReport({ sources, total }: { sources: Count[]; total: number }) {
  const groups = new Map<string, Count>();
  let missing = 0;
  let reported = 0;
  for (const row of sources) {
    reported += row.count;
    const name = row.label.trim().replace(/\s+/g, " ");
    if (!name || /^не указан$/i.test(name)) {
      missing += row.count;
      continue;
    }
    const label = /^(krisha|крыша)([. ]?kz)?$/i.test(name) ? "Krisha.kz" : name;
    const key = label.toLowerCase();
    const group = groups.get(key) ?? { label, count: 0 };
    group.count += row.count;
    groups.set(key, group);
  }
  const rows = [...groups.values()].sort((a, b) => b.count - a.count);
  return (
    <div className="space-y-2 rounded-lg bg-muted/50 p-3">
      <h4 className="text-xs font-semibold uppercase text-muted-foreground">Источники обращений за период</h4>
      {rows.map(row => (
        <div key={row.label} className="flex justify-between gap-3 text-sm">
          <span className="break-all">{row.label}</span>
          <span className="tabular-nums">{row.count}</span>
        </div>
      ))}
      {missing > 0 && <p className="text-xs text-muted-foreground">Источник не заполнен у {missing} из {total} обращений</p>}
      {/* crm_insights возвращает только первые 30 групп. */}
      {reported < total && <p className="text-xs text-muted-foreground">Вне списка источников · {total - reported}</p>}
      {!total && <p className="text-sm text-muted-foreground">Нет обращений за период</p>}
    </div>
  );
}

function List({ title, data }: { title: string; data: Count[] }) {
  return <div className="space-y-1 rounded-lg bg-muted/50 p-3">
    <h4 className="text-xs font-semibold uppercase text-muted-foreground">{title}</h4>
    {!data.length && <p className="text-sm text-muted-foreground">Нет данных</p>}
    {data.map(row => <div key={row.label} className="flex justify-between gap-3 text-sm">
      <span>{row.label}</span><span className="tabular-nums">{row.count}{row.overdue ? " · просрочено " + row.overdue : ""}</span>
    </div>)}
  </div>;
}

export function FinanceReport({ finance }: { finance: CrmInsightsData["finance"] }) {
  const coverage = finance.withExpenses + " из " + finance.deals + " оформленных сделок с учётом расходов";
  return (
    <section className="space-y-3 crm-panel min-w-0 p-4 xl:col-span-2">
      <h3 className="font-semibold">Финансы по датам оформления</h3>
      <dl className="grid grid-cols-1 min-[420px]:grid-cols-2 gap-3 sm:grid-cols-4">
        <div><dt className="text-xs text-muted-foreground">Оборот сделок</dt><dd>{formatMoney(finance.turnover)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Комиссия</dt><dd>{formatMoney(finance.commission)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Учтённые расходы</dt><dd>{finance.expenses == null ? "—" : formatMoney(finance.expenses)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Прибыль по сделкам с расходами</dt><dd>{finance.profit == null ? "—" : formatMoney(finance.profit)}</dd></div>
      </dl>
      <p className="text-xs text-muted-foreground">{coverage}</p>
    </section>
  );
}

export default function CrmInsights({ data, showRentals }: { data: CrmInsightsData; showRentals: boolean }) {
  return (
    <div className="space-y-4">
      <div className="grid items-start gap-4 xl:grid-cols-2">
        <div className="min-w-0 space-y-4">
          <section className="space-y-3 crm-panel min-w-0 p-4">
            <h3 className="font-semibold">Клиенты</h3>
            <p className="text-sm">Обращений за период {data.clients.new} · Сейчас в работе {data.clients.active}</p>
            {data.clients.unclassified > 0 && <p className="text-xs text-muted-foreground">За всё время без распознанной категории недвижимости · {data.clients.unclassified}. Эти записи исключены из отчёта по обращениям.</p>}
            {data.clients.withoutLinkedDeal > 0 && <p className="text-xs text-muted-foreground">
              Среди обращений за период со статусом «Сделка завершена» без связанной сделки · {data.clients.withoutLinkedDeal}
            </p>}
            <div className="grid items-start gap-2 sm:grid-cols-2">
              <SourceReport sources={data.sources} total={data.clients.new} />
              <List title="Текущие статусы клиентов" data={data.funnel} />
            </div>
          </section>
          <section className="space-y-3 crm-panel min-w-0 p-4">
            <h3 className="font-semibold">Подборки и просмотры</h3>
            <p className="text-sm">За период · отправлено {data.viewings.sent} · просмотров {data.viewings.viewed}
              {data.undatedRejections !== undefined && " · отказов " + data.viewings.rejected}</p>
            {data.undatedRejections === undefined
              ? <p className="text-sm text-muted-foreground">Отказы за период станут доступны после обновления аналитики в Supabase.</p>
              : <List title="Причины отказов за период" data={data.reasons} />}
            {!!data.undatedRejections && <p className="text-xs text-muted-foreground">Текущих отказов без подтверждённой даты: {data.undatedRejections}</p>}
          </section>
        </div>
        <div className="min-w-0 space-y-4">
          <section className="space-y-3 crm-panel min-w-0 p-4">
            <h3 className="font-semibold">Объекты в работе</h3>
            <p className="text-sm">Доступны в CRM · {data.properties}</p>
            <p className="text-xs text-muted-foreground">Объявления Krisha учитываются при связи с собственником, подборкой или открытой задачей.</p>
            <p className="text-sm">Изменения цен за период · повышений {data.priceChanges.raised} · снижений {data.priceChanges.lowered}</p>
            <div className="grid items-start gap-2 sm:grid-cols-2">
              <div className="min-w-0 space-y-2">
                <List title="Каталоги" data={data.propertySources} />
                <List title="Тип недвижимости" data={data.propertyTypes} />
              </div>
              <List title="Районы" data={data.districts} />
            </div>
          </section>
          {showRentals && <section className="space-y-2 crm-panel min-w-0 p-4">
            <h3 className="font-semibold">Сроки аренды на сегодня</h3>
            <dl className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <div><dt>Действуют</dt><dd className="font-semibold">{data.rentals.active}</dd></div>
              <div><dt>Запланированы</dt><dd className="font-semibold">{data.rentals.scheduled}</dd></div>
              <div><dt>Закончились</dt><dd className="font-semibold">{data.rentals.ended}</dd></div>
              <div><dt>Без дат</dt><dd className="font-semibold">{data.rentals.undated}</dd></div>
            </dl>
          </section>}
          <section className="space-y-3 crm-panel min-w-0 p-4">
            <h3 className="font-semibold">Задачи</h3>
            <p className="text-sm">Выполнено {data.tasks.done} · Сейчас просрочено {data.tasks.overdue} · Среднее время {data.tasks.hours == null ? "—" : Math.round(data.tasks.hours) + " ч"}</p>
            <List title="Открытые задачи по сотрудникам" data={data.workload} />
          </section>
        </div>
      </div>
      <section className="space-y-3 crm-panel min-w-0 p-4">
        <h3 className="font-semibold">Работа сотрудников</h3>
        {data.staff.length ? (
          <TableFrame scrollClassName="max-h-none">
            <DataTable className="min-w-[640px]">
              <thead>
                <tr>{["Сотрудник или участник", "Новые клиенты", "Просмотры", "Сделки", "Комиссия", "Сейчас просрочено"].map(label =>
                  <th key={label} scope="col">{label}</th>)}</tr>
              </thead>
              <tbody>{data.staff.map(row => <tr key={row.id}>
                <th scope="row" className="px-2 text-left font-medium">{row.label}</th>
                {[row.clients, row.viewings, row.deals, formatMoney(row.commission), row.overdue].map((value, i) =>
                  <td key={i} className="px-2 tabular-nums">{value}</td>)}
              </tr>)}</tbody>
            </DataTable>
          </TableFrame>
        ) : <p className="text-sm text-muted-foreground">Нет данных</p>}
      </section>
    </div>
  );
}
