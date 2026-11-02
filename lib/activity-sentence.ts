// Фраза журнала по схеме «кто → что сделал → с чем → когда».
// Чистые функции без серверных импортов — можно использовать и в API, и в UI.

export interface ActivityRowLike {
  id: number;
  client_table: string | null;
  client_id: number | string | null;
  client_name: string | null;
  action: string | null;
  message: string | null;
  changes?: Array<{ field?: string; label: string; oldValue: string; newValue: string }> | null;
  actor_name?: string | null;
  created_at: string;
}

export interface ActivityLine {
  id: number;
  headline: string;
  details: string[];
  created_at: string;
  href: string;
}

const MONEY_FIELDS = new Set(["amount", "amount_min", "price", "commission"]);

// «30 000 000» → «30 млн», «300 000» → «300 тыс.», остальное — как есть.
export function compactMoney(raw: string): string {
  const digits = String(raw || "").replace(/[^\d]/g, "");
  if (!digits) return raw || "—";
  const n = Number(digits);
  if (!Number.isFinite(n) || n === 0) return raw || "—";
  const fmt = (v: number) => String(Math.round(v * 10) / 10).replace(".", ",");
  if (n >= 1_000_000) return fmt(n / 1_000_000) + " млн";
  if (n >= 1_000) return fmt(n / 1_000) + " тыс.";
  return String(n);
}

function entityFor(table: string): string {
  if (table.startsWith("clients_")) return "клиента";
  if (table.startsWith("owners_")) return "собственника";
  if (table.startsWith("deals")) return "сделку";
  if (table === "properties") return "объект";
  if (table === "tasks") return "задачу";
  return "запись";
}

const VERBS: Record<string, string> = { create: "добавил", update: "изменил", delete: "удалил" };

export function activityLine(a: ActivityRowLike): ActivityLine {
  const actor = (a.actor_name || "").trim() || "Сотрудник";
  const table = a.client_table || "";
  const name = (a.client_name || "").trim();
  const action = a.action || "";
  const message = (a.message || "").trim();

  let headline: string;
  let details: string[] = [];

  if (VERBS[action]) {
    headline = `${actor} ${VERBS[action]} ${entityFor(table)}${name ? " " + name : ""}`;
    if (action === "update") {
      const ch = (a.changes || []).filter(c => c && c.label);
      details = ch.slice(0, 2).map(c => {
        const money = c.field ? MONEY_FIELDS.has(c.field) : false;
        const o = money ? compactMoney(c.oldValue) : (c.oldValue || "—");
        const n = money ? compactMoney(c.newValue) : (c.newValue || "—");
        return `${c.label}: ${o} → ${n}`;
      });
      if (ch.length > 2) details.push(`и ещё изменений: ${ch.length - 2}`);
      if (ch.length === 0 && message) details = [message];
    }
  } else {
    // task / event — текст события уже сформулирован при записи в журнал
    headline = `${actor}: ${message || "событие"}`;
    if (name) details = [(entityFor(table) === "клиента" ? "Клиент" : "Объект") + ": " + name];
  }

  const href = a.client_id != null && a.client_id !== ""
    ? `/activity?table=${encodeURIComponent(table)}&client=${encodeURIComponent(String(a.client_id))}`
    : "/activity";
  return { id: a.id, headline, details, created_at: a.created_at, href };
}
