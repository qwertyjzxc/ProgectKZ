"use client";
import { Exo_2 } from "next/font/google";

const exo = Exo_2({ subsets: ["latin", "cyrillic"] });

import { useState, useEffect, Suspense } from "react";
import { LinkedRecordLink as Link } from "@/components/LinkedCardNavigation";
import { useRouter } from "next/navigation";
import {
  AlertCircle, CalendarDays, UserPlus, UserCheck,
  History, ChevronRight, Loader2, CheckCircle2,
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
  stats: { newClientsToday: number; dueToday: number; overdue: number; activeDeals: number | null };
  attention: AttentionGroup[];
  myTasks: MyTask[];
  dealsDone: DealItem[];
  recentActivity: ActivityLine[];
}

const priorityDot: Record<string, string> = {
  "Высокий": "bg-red-500",
  "Средний": "bg-yellow-500",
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
  return <div className={"bg-card rounded-xl border p-4 " + className}>{children}</div>;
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
        <div className="space-y-1">
          {tasks.map(t => (
            <Link key={t.id} href={t.href} className="flex items-start gap-3 px-3 py-2.5 rounded-lg hover:bg-gray-50 transition-colors">
              <span className={"w-2 h-2 rounded-full shrink-0 mt-1.5 " + (priorityDot[t.priority] || "bg-gray-300")} title={t.priority ? "Приоритет: " + t.priority : undefined} />
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium text-gray-900 truncate">
                  <span className={"tabular-nums " + (t.overdue ? "text-red-600" : "text-gray-500")}>{t.time || t.date}</span>
                  {" — "}{t.title}
                </span>
                {t.subject && <span className="block text-xs text-gray-400 truncate mt-0.5">{t.subject}</span>}
              </span>
              <ChevronRight className="w-4 h-4 text-gray-300 shrink-0 mt-1" />
            </Link>
          ))}
        </div>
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

  const hour = new Date().getHours();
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
          {new Date().toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" })}
        </p>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-24 text-gray-400">
          <Loader2 className="w-6 h-6 animate-spin mr-2" />Загрузка обзора…
        </div>
      ) : !data ? (
        <div className="bg-white rounded-xl shadow-sm border p-8 text-center text-sm text-gray-500">
          Не удалось загрузить обзор
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 overflow-hidden rounded-xl border bg-card lg:grid-cols-4">
            {stats.map(s => (
              <button
                key={s.label}
                type="button"
                onClick={() => router.push(s.href)}
                className="group min-w-0 border-b border-r border-gray-100 px-4 py-3 text-left transition-colors hover:bg-gray-50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-blue-500 lg:border-b-0 last:border-r-0"
              >
                <div className="flex items-center justify-between gap-2 text-xs font-medium text-gray-600">
                  <span>{s.label}</span>
                  <span className={"grid size-8 shrink-0 place-items-center rounded-lg " + (s.alert ? "bg-red-50 text-red-600" : "bg-blue-50 text-blue-600")}><s.icon className="size-4" /></span>
                </div>
                <p className={"text-2xl font-semibold mt-1 tabular-nums " + (s.alert ? "text-red-600" : "text-gray-900")}>{s.value}</p>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-4 items-start">
            <MyTasksBlock tasks={data.myTasks} />
            <AttentionBlock groups={data.attention} />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
            {showDeals ? (
              <DealsDoneBlock deals={data.dealsDone} />
            ) : null}
            <div className={showDeals ? "" : "xl:col-span-2"}>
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
    <div className={exo.className}>
      <Suspense>
        <OverviewContent />
      </Suspense>
    </div>
  );
}
