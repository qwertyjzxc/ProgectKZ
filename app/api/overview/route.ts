import { NextRequest, NextResponse } from "next/server";
import { propertyDisplayTitle } from "@/lib/property-title";
import { requireUser } from "@/lib/route-auth";
import { almatyDayBounds, parseDueMs, dueTime, dueDateLabel } from "@/lib/almaty";
import { activityLine, type ActivityRowLike } from "@/lib/activity-sentence";
import { clientListLink, ownerListLink, propertyListLink, dealListLink } from "@/lib/notify-links";
import { formatMoney } from "@/lib/format";
import { CLOSED_DEAL_STATUSES } from "@/lib/deal-types";
import { dealReportingTime } from "@/lib/analytics-date";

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

// Клиент ушёл из активной базы: сделка завершена / закрыт без сделки /
// пауза. Остальные (в т.ч. пустой статус) — рабочие.
const INACTIVE_CLIENT_STATUSES = ["Сделка завершена", "Закрыт без сделки", "Приостановлен", "Заморожен"];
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
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const { supabase } = gate;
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

  // Запрашиваем все страницы даже при лимите PostgREST ниже 1000.
  // В каждом запросе сортировка завершается уникальным ключом.
  async function pages(load: (offset: number) => PromiseLike<{
    data: unknown[] | null; error: { message: string } | null; count: number | null
  }>) {
    const rows: Row[] = [];
    let total: number | null = null;
    do {
      const { data, error, count } = await load(rows.length);
      if (error || !data || (!data.length && total !== null && rows.length < total)) {
        console.error("[overview]", error?.message || "Incomplete page");
        return null;
      }
      if (!data.length) break;
      rows.push(...data as Row[]);
      total ??= count;
    } while (total === null || rows.length < total);
    return rows;
  }
  const options = (offset: number) => offset ? {} : { count: "exact" as const };
  const closedColumns = "id,name,client,amount,commission,completed,completion_date,created_at,category,broker";
  async function recentClosed(table: string) {
    const { data, error } = await supabase.from("crm_report_" + table)
      .select(closedColumns).in("completed", CLOSED_DEAL_STATUSES)
      .order("report_at", { ascending: false, nullsFirst: false }).order("id").limit(5);
    if (!error) return data;
    console.warn("[overview]", table, error.message);
    return pages(offset => supabase.from(table).select(closedColumns, options(offset))
      .in("completed", CLOSED_DEAL_STATUSES).order("id").range(offset, offset + 999));
  }
  const openTasks = (withClient: boolean) => pages(offset => supabase.from("tasks")
    .select("id,title,client,due_date,priority" + (withClient ? ",client_id,client_table" : ""), options(offset))
    .or('status.is.null,status.not.in.("Завершено","Отменена")').order("id").range(offset, offset + 999));

  const [
    tasksRaw, links, activeClientsRes, newTodayRes,
    recentTouched, props, owners, dealsAll, activityRaw, dealCounts, openDeals,
  ] = await Promise.all([
    // client_id/client_table появились в supabase-crm-upgrade.sql: без миграции
    // выбираем без них, чтобы главная не осталась без задач
    openTasks(true).then(full => full ?? openTasks(false)),
    profileId ? pages(offset => supabase.from("task_assignees").select("task_id,assignee_id", options(offset))
      .eq("assignee_id", profileId).order("task_id").range(offset, offset + 999)) : [],
    Promise.all(CLIENT_TABLES.map(c =>
      pages(offset => supabase.from(c.table).select("id,name,type,completed,created_at", options(offset))
        .is("archived_at", null)
        .or("completed.is.null,completed.not.in.(" + INACTIVE_CLIENT_STATUSES.map(s => '"' + s + '"').join(",") + ")")
        .neq("type", "")
        .order("created_at", { ascending: false }).order("id").range(offset, offset + 999))
    )),
    Promise.all(CLIENT_TABLES.map(c =>
      supabase.from(c.table).select("id", { count: "exact", head: true })
        .gte("created_at", new Date(todayStart).toISOString()).lt("created_at", new Date(todayEnd + 1).toISOString())
        .then(r => r.count, () => null)
    )),
    // Кто из клиентов/собственников «трогался» за последние STALE_DAYS дней
    pages(offset => supabase.from("client_activity").select("client_table,client_id", options(offset))
      .gte("created_at", staleBefore).order("created_at", { ascending: false }).order("id", { ascending: false }).range(offset, offset + 999)),
    pages(offset => supabase.from("properties").select("id,property_type,address,complex_name,district,city,rooms,area,area_unit,image_url,image_urls,price,broker_id", options(offset))
      .eq("status", "Активно").order("created_at", { ascending: false }).order("id").range(offset, offset + 999)),
    pages(offset => supabase.from("owners").select("id,name,documents,created_at", options(offset))
      .eq("status", "active").order("created_at", { ascending: false }).order("id").range(offset, offset + 999)),
    Promise.all(DEAL_TABLES.map(recentClosed)),
    soft(supabase.from("client_activity").select("id,client_table,client_id,client_name,action,message,changes,actor_name,created_at").order("created_at", { ascending: false }).limit(6)),
    Promise.all(DEAL_TABLES.map(table => supabase.from(table).select("id", { count: "exact", head: true })
      .or('completed.is.null,completed.not.in.("Сделка","Завершено","Отказ")')
      .then(result => result.count))),
    Promise.all(DEAL_TABLES.map(table => soft(supabase.from(table)
      .select("id,name,client,amount,category,broker,address,created_at")
      .or('completed.is.null,completed.not.in.("Сделка","Завершено","Отказ")')
      .order("created_at", { ascending: false }).limit(GROUP_LIMIT)))),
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
  })).sort((a, b) => (a.due ?? Infinity) - (b.due ?? Infinity));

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
  const stale = activeClients.filter(c => Date.parse(c.created_at) < now - STALE_DAYS * DAY_MS && !touched.has(clientKey(c.table, c.id)));
  const negotiating = activeClients.filter(c => c.status === "Переговоры");

  // ── Объекты и собственники ──────────────────────────────────────────────
  const noPhoto = ((props || []) as unknown as Row[]).filter(p => !hasPhoto(p));
  const incompleteProperties = ((props || []) as unknown as Row[]).filter(p => !p.address || !p.price || !p.broker_id);
  const ownersFlat = ((owners || []) as Row[]).map(r => ({
    id: r.id as number, name: String(r.name || "Без имени"), status: "Активный", documents: r.documents,
    created_at: String(r.created_at || ""), table: "owners", cat: "owners",
  }));
  const ownersNoDocs = ownersFlat.filter(o => !hasDocs(o.documents));
  const ownersWaiting = ownersFlat.filter(o =>
    Date.parse(o.created_at) < now - STALE_DAYS * DAY_MS && !touched.has(clientKey(o.table, o.id))
  );

  // ── Сделки ─────────────────────────────────────────────────────────────
  interface DealOut { id: number; client: string; type: string; amount: number; commission: number; stage: string; completion_date: string; responsible: string; created_at: string; href: string }
  const done: DealOut[] = [];
  (dealsAll as Array<Row[] | null>).forEach((rows, i) => {
    const table = DEAL_TABLES[i];
    for (const d of rows || []) {
      const out: DealOut = {
        id: d.id as number,
        client: String(d.client || d.name || "Без названия"),
        type: DEAL_TYPE_LABEL[table],
        amount: Number(d.amount) || 0,
        commission: Number(d.commission) || 0,
        stage: String(d.completed || ""),
        completion_date: String(d.completion_date || ""),
        responsible: String(d.broker || ""),
        created_at: String(d.created_at || ""),
        href: dealListLink(table.replace(/^deals_/, ""), d.category, d.id as number),
      };
      done.push(out);
    }
  });
  const reportTime = (d: DealOut) => dealReportingTime(d.completion_date, d.created_at) || 0;
  done.sort((a, b) => reportTime(b) - reportTime(a));
  const activeDealCount = dealCounts.some(count => count === null)
    ? null : dealCounts.reduce<number>((sum, count) => sum + (count || 0), 0);
  const recentOpenDeals = openDeals.flatMap((rows, i) => (rows || []).map(row => ({
    title: row.client || row.name || "Сделка",
    sub: [row.address, row.amount == null ? "" : formatMoney(row.amount), row.broker].filter(Boolean).join(" · "),
    createdAt: row.created_at,
    href: dealListLink(DEAL_TABLES[i].replace(/^deals_/, ""), row.category, row.id),
  }))).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));

  // ── «Требуют внимания» ──────────────────────────────────────────────────
  const taskHref = (t: (typeof tasks)[number]) => {
    const c = t.client_id ? clientByKey.get(clientKey(t.client_table, t.client_id)) : null;
    return c ? clientHref(c) : "/tasks?view=" + t.id;
  };
  const taskLine = (t: (typeof tasks)[number]): AttentionItem => ({
    title: t.title || "Без названия",
    sub: [t.client, dueDateLabel(t.due_date, true) + (dueTime(t.due_date) ? ", " + dueTime(t.due_date) : "")].filter(Boolean).join(" · "),
    href: taskHref(t),
  });
  const showingsToday = tasks.filter(t => t.due !== null && t.due >= todayStart && t.due <= todayEnd && /показ|просмотр/i.test(t.title));

  const attention: AttentionGroup[] = [
    group("open_deals", "Активные сделки", "blue", recentOpenDeals, activeDealCount ?? recentOpenDeals.length),
    group("objects_incomplete", "Объекты без адреса, цены или ответственного", "amber",
      incompleteProperties.slice(0, GROUP_LIMIT).map(p => ({ title: propertyDisplayTitle(p), sub: String(p.address || ""), href: propertyListLink(String(p.id)) })), incompleteProperties.length),
    group("overdue", "Просроченные задачи", "red", overdue.slice(0, GROUP_LIMIT).map(taskLine), overdue.length),
    group("showings", "Просмотр сегодня", "blue", showingsToday.slice(0, GROUP_LIMIT).map(taskLine), showingsToday.length),
    group("negotiating", "Клиенты на переговорах", "amber",
      negotiating.slice(0, GROUP_LIMIT).map(c => ({ title: c.name, sub: "Статус: Переговоры", href: clientHref(c) })), negotiating.length),
    group("no_task", "Клиенты без следующей задачи", "amber",
      noTask.slice(0, GROUP_LIMIT).map(c => ({ title: c.name, sub: "Следующее действие не назначено", href: clientHref(c) })), noTask.length),
    group("stale", `Нет контакта ${STALE_DAYS}+ дня`, "amber",
      stale.slice(0, GROUP_LIMIT).map(c => ({ title: c.name, sub: c.status || "Новый", href: clientHref(c) })), stale.length),
    group("no_photo", "Объекты без фото", "blue",
      noPhoto.slice(0, GROUP_LIMIT).map(p => ({ title: propertyDisplayTitle(p), sub: String(p.address || ""), href: propertyListLink(String(p.id)) })), noPhoto.length),
    group("owners_no_docs", "Собственники без документов", "blue",
      ownersNoDocs.slice(0, GROUP_LIMIT).map(o => ({ title: o.name, sub: o.status, href: ownerListLink(o.cat, o.id) })), ownersNoDocs.length),
    group("owners_waiting", "Собственник ждёт обратной связи", "amber",
      ownersWaiting.slice(0, GROUP_LIMIT).map(o => ({ title: o.name, sub: o.status, href: ownerListLink(o.cat, o.id) })), ownersWaiting.length),
  ].filter(g => g.count > 0 && !(
    (g.key === "no_task" && (!tasksRaw || tasksRaw.some(t => !("client_id" in t)))) ||
    (["stale", "owners_waiting"].includes(g.key) && !recentTouched) ||
    (["negotiating", "no_task", "stale"].includes(g.key) && activeClientsRes.includes(null))
  ));

  // ── «Мои задачи» ────────────────────────────────────────────────────────
  const myTasks = (profileId ? tasks.filter(t => t.assignee_ids.includes(profileId)) : [])
    .slice(0, 8)
    .map(t => {
      const c = t.client_id ? clientByKey.get(clientKey(t.client_table, t.client_id)) : null;
      return {
        id: t.id,
        time: dueTime(t.due_date),
        date: dueDateLabel(t.due_date, true),
        title: t.title,
        subject: t.client || c?.name || "",
        priority: t.priority,
        href: taskHref(t),
        overdue: t.due !== null && t.due < now,
      };
    });

  const recentActivity = ((activityRaw || []) as unknown as ActivityRowLike[]).map(activityLine);

  return NextResponse.json({
    partial: [tasksRaw, links, recentTouched, props, owners, activityRaw, ...activeClientsRes,
      ...newTodayRes, ...dealCounts, ...dealsAll, ...openDeals].includes(null),
    stats: {
      activeDeals: activeDealCount,
      newClientsToday: newTodayRes.includes(null) ? null : newTodayRes.reduce<number>((a, b) => a + (b ?? 0), 0),
      dueToday: tasksRaw ? dueToday.length : null,
      overdue: tasksRaw ? overdue.length : null,
    },
    attention,
    myTasks,
    dealsDone: done.slice(0, 5),
    recentActivity,
  });
}
