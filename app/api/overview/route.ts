import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { serviceClient } from "@/lib/supabase/service";
import { isAdminUser } from "@/lib/admin";
import { unauthorized } from "@/lib/route-auth";
import { almatyDayBounds, parseDueMs, dueTime, dueDateLabel } from "@/lib/almaty";
import { activityLine, type ActivityRowLike } from "@/lib/activity-sentence";
import { clientListLink, ownerListLink, propertyListLink, dealListLink } from "@/lib/notify-links";

const DEAL_TABLES = ["deals_kvartiry", "deals_pomescheniya", "deals_zemlya"] as const;
const DEAL_TYPE_LABEL: Record<string, string> = {
  deals_kvartiry: "Квартира",
  deals_pomescheniya: "Коммерческая недвижимость",
  deals_zemlya: "Земельный участок",
};
const CLIENT_TABLES = [
  { table: "clients_arenda", category: "arenda", label: "Аренда" },
  { table: "clients_prodaja", category: "prodaja", label: "Покупка" },
] as const;
const OWNER_TABLES = [
  { table: "owners_kvartiry", cat: "kvartiry" },
  { table: "owners_pomescheniya", cat: "pomescheniya" },
  { table: "owners_doma", cat: "doma" },
  { table: "owners_zemlya", cat: "zemlya" },
] as const;

// Клиент ушёл из активной базы: сделка завершена / закрыт без сделки /
// пауза. Остальные (в т.ч. пустой статус) — рабочие.
const INACTIVE_CLIENT_STATUSES = ["Сделка завершена", "Закрыт без сделки", "Приостановлен", "Заморожен"];
const DEAL_CLOSED = ["Завершено", "Сделка", "Отказ"];
const OWNER_WAITING_STATUSES = ["Новый собственник", "Оценка объекта"];
const STALE_DAYS = 3;
const GROUP_LIMIT = 3;
const DAY_MS = 86_400_000;

type Row = Record<string, unknown>;

interface AttentionItem { title: string; sub: string; href: string }
interface AttentionGroup { key: string; label: string; tone: "red" | "amber" | "blue"; count: number; items: AttentionItem[] }

function group(key: string, label: string, tone: AttentionGroup["tone"], items: AttentionItem[], count = items.length): AttentionGroup {
  return { key, label, tone, count, items: items.slice(0, GROUP_LIMIT) };
}

// Вложения собственников хранятся JSON-массивом (иногда объектом или пустой строкой).
function hasDocs(raw: unknown): boolean {
  const s = String(raw ?? "").trim();
  if (!s) return false;
  try {
    const p = JSON.parse(s);
    if (Array.isArray(p)) return p.length > 0;
    if (p && typeof p === "object") return Object.values(p).some(v => (Array.isArray(v) ? v.length > 0 : !!v));
    return !!p;
  } catch {
    return true;
  }
}

function hasPhoto(r: Row): boolean {
  if (String(r.image_url || "").trim()) return true;
  const urls = r.image_urls;
  if (Array.isArray(urls)) return urls.length > 0;
  if (typeof urls === "string") return urls.trim() !== "" && urls.trim() !== "[]";
  return false;
}

export async function GET(request: NextRequest) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  // Гейт как в остальных ручках: без сессии — 401, а не частичный ответ
  if (!user) return unauthorized();
  const isAdmin = await isAdminUser(user.id);
  const profileId = Number(request.nextUrl.searchParams.get("profile_id") || 0);

  const now = Date.now();
  const { start: todayStart, end: todayEnd } = almatyDayBounds();
  const staleBefore = new Date(now - STALE_DAYS * DAY_MS).toISOString();

  // Все независимые запросы — параллельно: последовательные await-ы
  // складывали латентность Supabase в секунды. Каждый запрос «мягкий»:
  // сбой одного блока не должен ронять всю главную.
  const soft = async <T,>(p: PromiseLike<{ data: T | null; error: unknown }>): Promise<T | null> => {
    try {
      const r = await p;
      return r.error ? null : r.data;
    } catch {
      return null;
    }
  };

  const [
    tasksRaw, links, activeClientsRes, newTodayRes,
    recentTouched, props, owners, dealsAll, activityRaw,
  ] = await Promise.all([
    // client_id/client_table появились в supabase-clients-card-v2.sql: без миграции
    // выбираем без них, чтобы главная не осталась без задач
    soft(supabase.from("tasks").select("id,title,client,client_id,client_table,due_date,status,priority").neq("status", "Завершено").order("due_date", { ascending: true }).limit(1000))
      .then(full => full ?? soft(supabase.from("tasks").select("id,title,client,due_date,status,priority").neq("status", "Завершено").order("due_date", { ascending: true }).limit(1000))),
    soft(supabase.from("task_assignees").select("task_id,assignee_id")),
    Promise.all(CLIENT_TABLES.map(c =>
      soft(serviceClient.from(c.table).select("id,name,type,completed,created_at,broker")
        .not("completed", "in", "(" + INACTIVE_CLIENT_STATUSES.map(s => '"' + s + '"').join(",") + ")")
        .order("created_at", { ascending: false }).limit(1000))
    )),
    Promise.all(CLIENT_TABLES.map(c =>
      serviceClient.from(c.table).select("id", { count: "exact", head: true })
        .gte("created_at", new Date(todayStart).toISOString()).lte("created_at", new Date(todayEnd).toISOString())
        .then(r => r.count ?? 0, () => 0)
    )),
    // Кто из клиентов/собственников «трогался» за последние STALE_DAYS дней
    soft(serviceClient.from("client_activity").select("client_table,client_id,created_at")
      .gte("created_at", staleBefore).order("created_at", { ascending: false }).limit(3000)),
    soft(supabase.from("properties").select("id,title,address,image_url,image_urls").order("created_at", { ascending: false }).limit(500)),
    Promise.all(OWNER_TABLES.map(o =>
      soft(supabase.from(o.table).select("id,name,status,documents,created_at").order("created_at", { ascending: false }).limit(500))
    )),
    isAdmin
      ? Promise.all(DEAL_TABLES.map(t =>
          soft(supabase.from(t).select("id,name,client,amount,completed,completion_date,created_at,category,type,broker,date").order("created_at", { ascending: false }).limit(300))
        ))
      : Promise.resolve([] as Array<Row[] | null>),
    soft(supabase.from("client_activity").select("id,client_table,client_id,client_name,action,message,changes,actor_name,created_at").order("created_at", { ascending: false }).limit(6)),
  ]);

  // ── Задачи ──────────────────────────────────────────────────────────────
  const assigneesByTask = new Map<number, number[]>();
  for (const l of ((links || []) as unknown as Array<{ task_id: number; assignee_id: number }>)) {
    const arr = assigneesByTask.get(l.task_id) || [];
    arr.push(l.assignee_id);
    assigneesByTask.set(l.task_id, arr);
  }
  const tasks = ((tasksRaw || []) as unknown as Row[]).map(t => ({
    id: t.id as number,
    title: String(t.title || ""),
    client: String(t.client || ""),
    client_id: t.client_id ? Number(t.client_id) : null,
    client_table: String(t.client_table || ""),
    due_date: String(t.due_date || ""),
    due: parseDueMs(String(t.due_date || "")),
    priority: String(t.priority || ""),
    assignee_ids: assigneesByTask.get(t.id as number) || [],
  }));

  // Просрочено — срок уже прошёл; «на сегодня» — срок сегодня и ещё впереди.
  // Карточки не пересекаются: задача не считается дважды.
  const overdue = tasks.filter(t => t.due !== null && t.due < now);
  const dueToday = tasks.filter(t => t.due !== null && t.due >= now && t.due >= todayStart && t.due <= todayEnd);

  // ── Клиенты ─────────────────────────────────────────────────────────────
  interface ActiveClient { id: number; name: string; type: string; status: string; created_at: string; table: string; category: string }
  const activeClients: ActiveClient[] = [];
  (activeClientsRes as unknown[]).forEach((res, i) => {
    for (const r of ((res || []) as unknown as Row[])) {
      activeClients.push({
        id: r.id as number,
        name: String(r.name || "Без имени"),
        type: String(r.type || ""),
        status: String(r.completed || ""),
        created_at: String(r.created_at || ""),
        table: CLIENT_TABLES[i].table,
        category: CLIENT_TABLES[i].category,
      });
    }
  });
  const clientHref = (c: { category: string; type: string; id: number }) => clientListLink(c.category, c.type, c.id);
  const clientKey = (table: string, id: number | string) => table + ":" + id;
  const clientByKey = new Map(activeClients.map(c => [clientKey(c.table, c.id), c]));

  const openTaskClients = new Set<string>();
  for (const t of tasks) if (t.client_id && t.client_table) openTaskClients.add(clientKey(t.client_table, t.client_id));

  const touched = new Set<string>();
  for (const a of ((recentTouched || []) as unknown as Row[])) touched.add(clientKey(String(a.client_table), a.client_id as number));

  const noTask = activeClients.filter(c => !openTaskClients.has(clientKey(c.table, c.id)));
  const stale = activeClients.filter(c => c.created_at < staleBefore && !touched.has(clientKey(c.table, c.id)));
  const negotiating = activeClients.filter(c => c.status === "Переговоры");

  // ── Объекты и собственники ──────────────────────────────────────────────
  const noPhoto = ((props || []) as unknown as Row[]).filter(p => !hasPhoto(p));
  const ownersFlat: Array<{ id: number; name: string; status: string; documents: unknown; created_at: string; table: string; cat: string }> = [];
  (owners as Array<Row[] | null>).forEach((rows, i) => {
    for (const r of rows || []) {
      ownersFlat.push({
        id: r.id as number, name: String(r.name || "Без имени"), status: String(r.status || ""),
        documents: r.documents, created_at: String(r.created_at || ""),
        table: OWNER_TABLES[i].table, cat: OWNER_TABLES[i].cat,
      });
    }
  });
  const ownersNoDocs = ownersFlat.filter(o => !hasDocs(o.documents));
  const ownersWaiting = ownersFlat.filter(o =>
    OWNER_WAITING_STATUSES.includes(o.status) && o.created_at < staleBefore && !touched.has(clientKey(o.table, o.id))
  );

  // ── Сделки (только админам) ─────────────────────────────────────────────
  interface DealOut { id: number; client: string; type: string; amount: number; stage: string; completion_date: string; responsible: string; created_at: string; href: string }
  const inWork: DealOut[] = [];
  const done: DealOut[] = [];
  (dealsAll as Array<Row[] | null>).forEach((rows, i) => {
    const table = DEAL_TABLES[i];
    for (const d of rows || []) {
      const out: DealOut = {
        id: d.id as number,
        client: String(d.client || d.name || "Без названия"),
        type: DEAL_TYPE_LABEL[table],
        amount: Number(d.amount) || 0,
        stage: String(d.completed || ""),
        completion_date: String(d.completion_date || ""),
        responsible: String(d.broker || ""),
        created_at: String(d.created_at || ""),
        href: dealListLink(table.replace(/^deals_/, ""), d.category, d.id as number),
      };
      const st = out.stage;
      if (st === "Сделка" || st === "Завершено") done.push(out);
      else if (!DEAL_CLOSED.includes(st)) inWork.push(out);
    }
  });
  inWork.sort((a, b) => (b.created_at > a.created_at ? 1 : -1));
  done.sort((a, b) => (b.completion_date || b.created_at) > (a.completion_date || a.created_at) ? 1 : -1);

  // ── «Требуют внимания» ──────────────────────────────────────────────────
  const taskHref = (t: (typeof tasks)[number]) => {
    const c = t.client_id ? clientByKey.get(clientKey(t.client_table, t.client_id)) : null;
    return c ? clientHref(c) : "/tasks";
  };
  const taskLine = (t: (typeof tasks)[number]): AttentionItem => ({
    title: t.title || "Без названия",
    sub: [t.client, dueDateLabel(t.due_date, true) + (dueTime(t.due_date) ? ", " + dueTime(t.due_date) : "")].filter(Boolean).join(" · "),
    href: taskHref(t),
  });
  const showingsToday = tasks.filter(t => t.due !== null && t.due >= todayStart && t.due <= todayEnd && /показ|просмотр/i.test(t.title));

  const attention: AttentionGroup[] = [
    group("overdue", "Просроченные задачи", "red", overdue.map(taskLine), overdue.length),
    group("showings", "Просмотр сегодня", "blue", showingsToday.map(taskLine), showingsToday.length),
    group("negotiating", "Клиенты на переговорах", "amber",
      negotiating.map(c => ({ title: c.name, sub: "Статус: Переговоры", href: clientHref(c) })), negotiating.length),
    group("no_task", "Клиенты без следующей задачи", "amber",
      noTask.map(c => ({ title: c.name, sub: "Следующее действие не назначено", href: clientHref(c) })), noTask.length),
    group("stale", `Нет контакта ${STALE_DAYS}+ дня`, "amber",
      stale.map(c => ({ title: c.name, sub: c.status || "Новый", href: clientHref(c) })), stale.length),
    group("no_photo", "Объекты без фото", "blue",
      noPhoto.map(p => ({ title: String(p.title || p.address || "Объект"), sub: String(p.address || ""), href: propertyListLink(String(p.id)) })), noPhoto.length),
    group("owners_no_docs", "Собственники без документов", "blue",
      ownersNoDocs.map(o => ({ title: o.name, sub: o.status, href: ownerListLink(o.cat, o.id) })), ownersNoDocs.length),
    group("owners_waiting", "Собственник ждёт обратной связи", "amber",
      ownersWaiting.map(o => ({ title: o.name, sub: o.status, href: ownerListLink(o.cat, o.id) })), ownersWaiting.length),
    ...(isAdmin
      ? [group("deals_unpaid", "Сделки в процессе — оплата не получена", "amber",
          inWork.map(d => ({ title: d.client, sub: [d.type, d.stage].filter(Boolean).join(" · "), href: d.href })), inWork.length)]
      : []),
  ].filter(g => g.count > 0);

  // ── «Мои задачи» ────────────────────────────────────────────────────────
  const myTasks = (profileId ? tasks.filter(t => t.assignee_ids.includes(profileId)) : [])
    .slice(0, 8)
    .map(t => {
      const c = t.client_id ? clientByKey.get(clientKey(t.client_table, t.client_id)) : null;
      return {
        id: t.id,
        time: dueTime(t.due_date),
        date: dueDateLabel(t.due_date),
        title: t.title,
        subject: t.client || c?.name || "",
        priority: t.priority,
        href: taskHref(t),
        overdue: t.due !== null && t.due < now,
      };
    });

  const recentActivity = ((activityRaw || []) as unknown as ActivityRowLike[]).map(activityLine);

  return NextResponse.json({
    stats: {
      newClientsToday: (newTodayRes as number[]).reduce((a, b) => a + b, 0),
      dueToday: dueToday.length,
      overdue: overdue.length,
      activeDeals: isAdmin ? inWork.length : null,
    },
    attention,
    myTasks,
    dealsInWork: isAdmin ? inWork.slice(0, 5) : [],
    dealsDone: isAdmin ? done.slice(0, 5) : [],
    recentActivity,
  });
}
