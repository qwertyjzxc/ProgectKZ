"use client";

import { useState, useEffect, Suspense } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  LayoutDashboard, AlertCircle, CalendarDays, UserPlus, Handshake, UserCheck,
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
  amount: number;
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
  dealsInWork: DealItem[];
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
  return <div className={"bg-white rounded-xl shadow-sm border p-5 " + className}>{children}</div>;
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
        <h2 className="text-lg font-semibold text-gray-900 flex items-center gap-2">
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
      <CardTitle icon={AlertCircle} iconClass="text-red-500" title="Требуют внимания" hint="Что нужно проверить сегодня" />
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
      <CardTitle icon={UserCheck} iconClass="text-blue-600" title="Мои задачи" hint="Назначены на меня · открытые" action={{ href: "/tasks", label: "Все задачи" }} />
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

function DealsInWorkBlock({ deals }: { deals: DealItem[] }) {
  return (
    <Card>
      <CardTitle icon={Handshake} iconClass="text-blue-600" title="Сделки в работе" hint="Ещё не завершены" action={{ href: "/deals", label: "Все сделки" }} />
      {deals.length === 0 ? (
        <p className="text-sm text-gray-400">Сделок в работе нет</p>
      ) : (
        <div className="space-y-1">
          {deals.map(d => (
            <Link key={d.type + d.id} href={d.href} className="flex items-center gap-3 px-3 py-2.5 rounded-lg hover:bg-gray-50 transition-colors">
              <span className="flex-1 min-w-0">
                <span className="block text-sm font-medium text-gray-900 truncate">{d.client}</span>
                <span className="block text-xs text-gray-400 truncate mt-0.5">{[d.type, d.stage].filter(Boolean).join(" · ")}</span>
              </span>
              <span className="text-sm font-semibold text-gray-900 shrink-0">{d.amount ? formatMoney(d.amount) : "—"}</span>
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
      <CardTitle icon={CheckCircle2} iconClass="text-green-600" title="Последние завершённые сделки" hint="Видно только руководителю и админу" />
      {deals.length === 0 ? (
        <p className="text-sm text-gray-400">Завершённых сделок пока нет</p>
      ) : (
        <div className="overflow-x-auto -mx-1">
          <table className="w-full text-sm min-w-[560px]">
            <thead>
              <tr className="text-left text-xs text-gray-400">
                <th className="font-medium px-3 pb-2">Клиент</th>
                <th className="font-medium px-3 pb-2">Тип недвижимости</th>
                <th className="font-medium px-3 pb-2 text-right">Сумма</th>
                <th className="font-medium px-3 pb-2">Дата завершения</th>
                <th className="font-medium px-3 pb-2">Ответственный</th>
              </tr>
            </thead>
            <tbody>
              {deals.map(d => (
                <tr key={d.type + d.id} className="border-t border-gray-100 hover:bg-gray-50">
                  <td className="px-3 py-2 max-w-[160px] truncate"><Link href={d.href} className="font-medium text-gray-900 hover:text-blue-600">{d.client}</Link></td>
                  <td className="px-3 py-2 text-gray-600">{d.type}</td>
                  <td className="px-3 py-2 text-right font-semibold tabular-nums whitespace-nowrap">{d.amount ? formatMoney(d.amount) : "—"}</td>
                  <td className="px-3 py-2 text-gray-600 whitespace-nowrap">{d.completion_date ? formatDateOnly(d.completion_date) : "—"}</td>
                  <td className="px-3 py-2 text-gray-600 truncate max-w-[140px]">{d.responsible || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

function ActivityBlock({ lines }: { lines: ActivityLine[] }) {
  return (
    <Card>
      <CardTitle icon={History} iconClass="text-blue-600" title="Последние события" hint="Кто, что и с чем сделал" action={{ href: "/activity", label: "Весь журнал" }} />
      {lines.length === 0 ? (
        <p className="text-sm text-gray-400">Событий пока нет</p>
      ) : (
        <div className="space-y-1">
          {lines.map(a => (
            <Link key={a.id} href={a.href} className="block px-3 py-2.5 rounded-lg hover:bg-gray-50 transition-colors">
              <p className="text-sm text-gray-900">{a.headline}</p>
              {a.details.map((d, i) => <p key={i} className="text-sm text-gray-600 mt-0.5">{d}</p>)}
              <p className="text-xs text-gray-400 mt-0.5">{formatTime(a.created_at)}</p>
            </Link>
          ))}
        </div>
      )}
    </Card>
  );
}

function OverviewContent() {
  const router = useRouter();
  const { currentProfile } = useProfile();
  const [data, setData] = useState<OverviewData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const pid = currentProfile?.id ? "?profile_id=" + currentProfile.id : "";
    fetch("/api/overview" + pid)
      .then(async res => {
        const json = await res.json();
        if (cancelled) return;
        if (res.ok) setData(json);
        setLoading(false);
      })
      .catch(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [currentProfile?.id]);

  const hour = new Date().getHours();
  const greeting = hour < 5 ? "Доброй ночи" : hour < 12 ? "Доброе утро" : hour < 18 ? "Добрый день" : "Добрый вечер";
  const firstName = (profileName(currentProfile) || "").split(" ")[0];
  const isAdmin = currentProfile?.role === "admin";

  const stats = [
    { label: "Новые клиенты сегодня", value: data?.stats.newClientsToday ?? "—", icon: UserPlus, alert: false, href: "/clients" },
    { label: "Задачи на сегодня", value: data?.stats.dueToday ?? "—", icon: CalendarDays, alert: false, href: "/tasks" },
    { label: "Просрочено", value: data?.stats.overdue ?? "—", icon: AlertCircle, alert: (data?.stats.overdue || 0) > 0, href: "/tasks" },
    ...(isAdmin ? [{ label: "Активные сделки", value: data?.stats.activeDeals ?? "—", icon: Handshake, alert: false, href: "/deals" }] : []),
  ];

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
          <LayoutDashboard className="w-6 h-6 text-blue-600" />
          {greeting}{firstName ? ", " + firstName : ""}!
        </h1>
        <p className="text-sm text-gray-500 mt-1">
          {new Date().toLocaleDateString("ru-RU", { weekday: "long", day: "numeric", month: "long" })} · вот чем заняться сегодня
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
          <div className={"grid grid-cols-2 gap-4 " + (isAdmin ? "xl:grid-cols-4" : "xl:grid-cols-3")}>
            {stats.map(s => (
              <button
                key={s.label}
                type="button"
                onClick={() => router.push(s.href)}
                className="bg-white rounded-xl shadow-sm border p-5 text-left hover:border-blue-200 transition-colors"
              >
                <div className="flex items-center gap-2 text-sm text-gray-500">
                  <s.icon className={"w-4 h-4 shrink-0 " + (s.alert ? "text-red-500" : "text-blue-600")} />
                  <span className="truncate">{s.label}</span>
                </div>
                <p className={"text-3xl font-bold mt-1.5 tabular-nums " + (s.alert ? "text-red-600" : "text-gray-900")}>{s.value}</p>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
            <AttentionBlock groups={data.attention} />
            <MyTasksBlock tasks={data.myTasks} />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
            {isAdmin ? (
              <div className="space-y-4">
                <DealsInWorkBlock deals={data.dealsInWork} />
                <DealsDoneBlock deals={data.dealsDone} />
              </div>
            ) : null}
            <div className={isAdmin ? "" : "xl:col-span-2"}>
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
