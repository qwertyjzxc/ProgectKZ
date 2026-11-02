// Время по Алматы (UTC+5, без перехода на летнее) — чистые функции без
// серверных импортов: годятся и для API-роутов (Vercel живёт в UTC), и для тестов.

const ALMATY_OFFSET_MS = 5 * 3600_000;

// Границы «сегодня» по Алматы в эпохе-мс.
export function almatyDayBounds(now: Date = new Date()): { start: number; end: number } {
  const [y, m, d] = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Almaty", year: "numeric", month: "2-digit", day: "2-digit",
  }).format(now).split("-").map(Number);
  const start = Date.UTC(y, m - 1, d) - ALMATY_OFFSET_MS;
  return { start, end: start + 86_399_999 };
}

// Срок задачи → эпоха-мс. Срок без часового пояса ("2026-10-15T12:00") вводится
// пользователем по Алматы — на сервере его нельзя читать как UTC (сдвиг на 5 часов).
// Срок без времени ("2026-10-15", "15.10.2026") действует до конца этого дня.
export function parseDueMs(s: string | null | undefined): number | null {
  const v = (s || "").trim();
  if (!v) return null;
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) return Date.parse(`${m[1]}-${m[2]}-${m[3]}T23:59:59+05:00`);
  m = v.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (m) return Date.parse(`${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}T23:59:59+05:00`);
  m = v.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2})?$/);
  if (m) return Date.parse(`${m[1]}T${m[2]}${m[3] || ":00"}+05:00`);
  const t = Date.parse(v);
  return isNaN(t) ? null : t;
}

// «HH:MM» из срока задачи, если время в нём указано.
export function dueTime(s: string | null | undefined): string {
  const m = (s || "").match(/[T ](\d{2}:\d{2})/);
  return m ? m[1] : "";
}

// «15.10» / «15.10.2026» из срока задачи.
export function dueDateLabel(s: string | null | undefined, withYear = false): string {
  const v = (s || "").trim();
  let m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return withYear ? `${m[3]}.${m[2]}.${m[1]}` : `${m[3]}.${m[2]}`;
  m = v.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/);
  if (m) return withYear ? `${m[1].padStart(2, "0")}.${m[2].padStart(2, "0")}.${m[3]}` : `${m[1].padStart(2, "0")}.${m[2].padStart(2, "0")}`;
  return v;
}
