"use client";

import { ReportSkeleton } from "@/components/ui/report-skeleton";

import { useState, useEffect, Suspense } from "react";
import { LinkedRecordLink as Link } from "@/components/LinkedCardNavigation";
import { useRouter } from "next/navigation";
import {
  AlertCircle, CalendarDays, UserPlus, UserCheck,
  History, ChevronRight, CheckCircle2,
} from "lucide-react";
import { useProfile, profileName } from "@/lib/profile-context";
import { formatMoney, formatDateOnly } from "@/lib/format";

interface AttentionItem { title: string; sub: string; href: string }
interface AttentionGroup { key: string; label: string; tone: "red" | "amber" | "blue"; count: number; items: AttentionItem[] }

interface MyTask {
  id: number;
  time: string;
  date: string;
  title: string;
  subject: string;
  priority: string;
  href: string;
  overdue: boolean;
}

interface DealItem {
  id: number;
  client: string;
  type: string;
  commission: number;
  stage: string;
  completion_date: string;
  responsible: string;
  href: string;
}

interface ActivityLine {
  id: number;
  headline: string;
  details: string[];
  created_at: string;
  href: string;
}

interface OverviewData {
  partial: boolean;
  stats: { newClientsToday: number | null; dueToday: number | null; overdue: number | null; activeDeals: number | null };
  attention: AttentionGroup[];
  myTasks: MyTask[];
  dealsDone: DealItem[];
  recentActivity: ActivityLine[];
}

const priorityDot: Record<string, string> = {
  "Высокий": "bg-red-500",
  "Средний": "bg-amber-500",
  "Низкий": "bg-blue-500",
};

const toneDot: Record<AttentionGroup["tone"], string> = {
  red: "bg-red-500",
  amber: "bg-amber-500",
  blue: "bg-blue-500",
};

const toneBadge: Record<AttentionGroup["tone"], string> = {
  red: "bg-red-50 text-red-700",
  amber: "bg-amber-50 text-amber-700",
  blue: "bg-blue-50 text-blue-700",
};

function formatTime(s: string): string {
  const d = new Date(s);
  if (isNaN(d.getTime())) return "";
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return "только что";
  if (diffMin < 60) return diffMin + " мин назад";
  const h = Math.floor(diffMin / 60);
  if (h < 24) return h + " ч назад";
  return d.toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit" });
}

function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={"crm-panel p-4 " + className}>{children}</div>;
}

function CardTitle({ icon: Icon, iconClass, title, hint, action }: {
  icon: React.ComponentType<{ className?: string }>;
  iconClass: string;
  title: string;
  hint?: string;
  action?: { href: string; label: string };
}) {
  return (
    <div className="flex items-start justify-between gap-3 mb-3">
      <div className="min-w-0">
        <h2 className="text-base font-semibold text-gray-900 flex items-center gap-2">
          <Icon className={"w-5 h-5 shrink-0 " + iconClass} />{title}
        </h2>
        {hint && <p className="text-sm text-gray-500 mt-0.5">{hint}</p>}
      </div>
      {action && <Link href={action.href} className="text-sm text-blue-600 hover:underline shrink-0">{action.label}</Link>}
    </div>
  );
}

function AttentionBlock({ groups }: { groups: AttentionGroup[] }) {
  return (
    <Card>
      <CardTitle icon={AlertCircle} iconClass="text-red-500" title="Требуют внимания" />
      {groups.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-green-700 bg-green-50 rounded-lg px-3 py-2.5">
          <CheckCircle2 className="w-4 h-4" />Всё чисто — срочных дел нет
        </p>
      ) : (
        <div className="space-y-4">
          {groups.map(g => (
            <div key={g.key}>
              <div className="flex items-center justify-between px-3 mb-1">
                <span className="flex items-center gap-2 text-sm font-medium text-gray-700">
                  <span className={"w-2 h-2 rounded-full shrink-0 " + toneDot[g.tone]} />{g.label}
                </span>
                <span className={"text-xs font-semibold rounded-full px-2 py-0.5 " + toneBadge[g.tone]}>{g.count}</span>
              </div>
              {g.items.map((it, i) => (
                <Link key={g.key + i} href={it.href} className="flex items-center gap-3 px-3 py-2 rounded-lg hover:bg-gray-50 transition-colors">
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm text-gray-900 truncate">{it.title}</span>
                    {it.sub && <span className="block text-xs text-gray-400 truncate">{it.sub}</span>}
                  </span>
                  <ChevronRight className="w-4 h-4 text-gray-300 shrink-0" />
                </Link>
              ))}
              {g.count > g.items.length && (
                <p className="px-3 text-xs text-gray-400">и ещё {g.count - g.items.length}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function MyTasksBlock({ tasks }: { tasks: MyTask[] }) {
  return (
    <Card>
      <CardTitle icon={UserCheck} iconClass="text-blue-600" title="Мои задачи" action={{ href: "/tasks", label: "Все задачи" }} />
      {tasks.length === 0 ? (
        <p className="text-sm text-gray-400 px-3 py-2">На вас ничего не назначено</p>
      ) : (
        <ul className="@container divide-y divide-border/70 border-t border-border/70">
          {tasks.map(t => (
            <li key={t.id}>
              <Link href={t.href} className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 gap-y-1 rounded-md px-1.5 py-3 transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-primary @[21rem]:grid-cols-[auto_minmax(0,1fr)_auto]">
                <span className={"mt-1.5 size-2 rounded-full " + (priorityDot[t.priority] || "bg-muted-foreground")}
                  title={t.priority ? "Приоритет: " + t.priority : undefined}>
                  {t.priority && <span className="sr-only">Приоритет {t.priority}</span>}
                </span>
                <span className="min-w-0">
                  <span className="line-clamp-2 break-words text-sm font-semibold leading-5 text-foreground" title={t.title}>{t.title}</span>
                  {t.subject && t.subject !== t.title && (
                    <span className="mt-0.5 block truncate text-xs leading-4 text-muted-foreground" title={t.subject}>{t.subject}</span>
                  )}
                </span>
                <span className={"col-start-2 flex items-baseline gap-x-2 whitespace-nowrap text-xs tabular-nums @[21rem]:col-start-3 @[21rem]:flex-col @[21rem]:items-end @[21rem]:gap-y-0.5 " +
                  (t.overdue ? "text-red-600 dark:text-red-400" : "text-muted-foreground")}>
                  {t.overdue && <span className="sr-only">Просрочено</span>}
                  {t.time && <span className={"text-sm font-semibold leading-5 " + (t.overdue ? "" : "text-foreground")}>{t.time}</span>}
                  {t.date && <span className={t.time ? "leading-4" : "font-medium leading-5"}>{t.date}</span>}
                  {!t.date && !t.time && <span className="leading-5">Без срока</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function DealsDoneBlock({ deals }: { deals: DealItem[] }) {
  return (
    <Card>
      <CardTitle icon={CheckCircle2} iconClass="text-green-600" title="Последние сделки" />
      {deals.length === 0 ? (
        <p className="text-sm text-gray-400">Завершённых сделок пока нет</p>
      ) : (
        <div className="divide-y divide-gray-100">
          {deals.map(d => <Link key={d.type + d.id} href={d.href} className="flex items-center gap-3 rounded-lg px-2 py-3 transition-colors hover:bg-gray-50">
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-green-50 text-green-700"><CheckCircle2 className="size-4" /></span>
            <span className="min-w-0 flex-1"><span className="block truncate text-sm font-semibold">{d.client}</span><span className="block truncate text-xs text-gray-500">{[d.type, d.responsible].filter(Boolean).join(" · ")}</span></span>
            <span className="shrink-0 text-right"><span className="block text-sm font-semibold tabular-nums">{d.commission ? formatMoney(d.commission) : "—"}</span><span className="text-xs text-gray-500">{d.completion_date ? formatDateOnly(d.completion_date) : ""}</span></span>
            <ChevronRight className="size-4 shrink-0 text-gray-400" />
          </Link>)}
        </div>
      )}
    </Card>
  );
}

function ActivityBlock({ lines }: { lines: ActivityLine[] }) {
  return (
    <Card>
      <CardTitle icon={History} iconClass="text-blue-600" title="Последние события" action={{ href: "/activity", label: "Весь журнал" }} />
      {lines.length === 0 ? (
        <p className="text-sm text-gray-400">Событий пока нет</p>
      ) : (
        <div className="divide-y divide-gray-100">
          {lines.map(a => (
            <Link key={a.id} href={a.href} className="flex items-start gap-3 rounded-lg px-2 py-3 hover:bg-gray-50 transition-colors">
              <span className="mt-1.5 size-2 shrink-0 rounded-full bg-blue-400" />
              <span className="min-w-0 flex-1"><span className="block text-sm font-medium text-gray-900">{a.headline}</span>
                {a.details.map((d, i) => <span key={i} className="mt-0.5 block text-xs text-gray-500">{d}</span>)}
              </span><time className="shrink-0 text-xs tabular-nums text-gray-500">{formatTime(a.created_at)}</time>
            </Link>
          ))}
        </div>
      )}
    </Card>
  );
}

function OverviewContent() {
  const router = useRouter();
  const { currentProfile, loading: profileLoading } = useProfile();
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (profileLoading) return;
    const controller = new AbortController();
    const pid = currentProfile?.id ? "?profile_id=" + currentProfile.id : "";
    fetch("/api/overview" + pid, { signal: controller.signal })
      .then(async res => {
        const json = await res.json();
        if (controller.signal.aborted) return;
        if (res.ok) setData(json);
        setLoading(false);
      })
      .catch(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [currentProfile?.id, profileLoading]);

  const hour = Number(new Intl.DateTimeFormat("ru-RU", { timeZone: "Asia/Almaty", hour: "2-digit", hourCycle: "h23" }).format(new Date()));
  const greeting = hour < 5 ? "Доброй ночи" : hour < 12 ? "Доброе утро" : hour < 18 ? "Добрый день" : "Добрый вечер";
  const firstName = (profileName(currentProfile) || "").split(" ")[0];
  const showDeals = ["admin", "manager"].includes(currentProfile?.role || "") || !!data?.dealsDone.length;

  const stats = [
    { label: "Активные сделки", value: data?.stats.activeDeals ?? "—", icon: CheckCircle2, alert: false, href: "/deals" },
    { label: "Новые клиенты сегодня", value: data?.stats.newClientsToday ?? "—", icon: UserPlus, alert: false, href: "/clients" },
    { label: "Задачи на сегодня", value: data?.stats.dueToday ?? "—", icon: CalendarDays, alert: false, href: "/tasks" },
    { label: "Просроченные задачи", value: data?.stats.overdue ?? "—", icon: AlertCircle, alert: (data?.stats.overdue || 0) > 0, href: "/tasks" },
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight text-gray-900">
          {greeting}{firstName ? ", " + firstName : ""}!
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          {new Date().toLocaleDateString("ru-RU", { timeZone: "Asia/Almaty", weekday: "long", day: "numeric", month: "long" })}
        </p>
      </div>

      {loading ? (
        <ReportSkeleton />
      ) : !data ? (
        <div className="crm-panel p-8 text-center text-sm text-gray-500">
          Не удалось загрузить обзор
        </div>
      ) : (
        <>
          {data.partial && <p role="status" className="text-sm text-amber-700">Часть данных не загрузилась. Обновите страницу, чтобы увидеть полный обзор.</p>}
          <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
            {stats.map(s => (
              <button
                key={s.label}
                type="button"
                onClick={() => router.push(s.href)}
                className="crm-tile group p-3 text-left sm:p-5"
              >
                <div className="flex flex-wrap-reverse items-center justify-between gap-2 text-sm font-medium text-gray-600">
                  <span>{s.label}</span>
                  {s.alert && <s.icon className="size-5 shrink-0 text-red-600" />}
                </div>
                <p className={"text-2xl font-semibold mt-1 tabular-nums " + (s.alert ? "text-red-600" : "text-gray-900")}>{s.value}</p>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-4 items-start">
            <div className="min-w-0 space-y-4">
              <MyTasksBlock tasks={data.myTasks} />
              {showDeals && <DealsDoneBlock deals={data.dealsDone} />}
            </div>
            <div className="min-w-0 space-y-4">
              <AttentionBlock groups={data.attention} />
              <ActivityBlock lines={data.recentActivity} />
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default function OverviewPage() {
  return (
    <Suspense>
      <OverviewContent />
    </Suspense>
  );
}
