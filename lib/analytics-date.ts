import { catalogDirection } from "./deal-object-catalog";

const DAY_MS = 86_400_000;
const almatyZone = new Intl.DateTimeFormat("en", {
  timeZone: "Asia/Almaty",
  timeZoneName: "longOffset",
});

function almatyOffset(ts: number): number {
  const offset = almatyZone.formatToParts(ts).find(part => part.type === "timeZoneName")?.value;
  const match = /^GMT([+-])(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(offset ?? "");
  if (!match) return 0;
  return (match[1] === "-" ? -1 : 1) *
    (Number(match[2]) * 3600 + Number(match[3]) * 60 + Number(match[4] ?? 0)) * 1000;
}

export function analyticsAlmatyCalendar(ts: number): Date {
  return new Date(ts + almatyOffset(ts));
}

function localToInstant(wallTime: number): number {
  return wallTime - almatyOffset(wallTime - almatyOffset(wallTime));
}

// DatePicker returns ISO days. Empty bounds stay open.
export function orderedDays(from: string, to: string): [string, string] {
  return from && to && from > to ? [to, from] : [from, to];
}

export function analyticsDayBound(raw: string, endOfDay = false): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const [, year, month, day] = match;
  const date = Date.UTC(Number(year), Number(month) - 1, Number(day));
  if (new Date(date).toISOString().slice(0, 10) !== match[0]) return null;
  return endOfDay ? localToInstant(date + DAY_MS) - 1 : localToInstant(date);
}

export function dealReportingTime(completionDate: string | null | undefined, createdAt: string | null): number {
  const raw = completionDate?.trim() ?? "";
  const legacy = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{2}:\d{2}))?$/.exec(raw);
  const day = legacy ? `${legacy[3]}-${legacy[2].padStart(2, "0")}-${legacy[1].padStart(2, "0")}` : raw;
  const iso = legacy?.[4] ? day + "T" + legacy[4] : day;
  const time = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})(:\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i.exec(iso);
  let completed = analyticsDayBound(iso);
  if (time && analyticsDayBound(time[1]) !== null) {
    const parsed = Date.parse(`${time[1]}T${time[2]}${time[3] ?? ":00"}${time[4] ?? "Z"}`);
    if (Number.isFinite(parsed)) completed = time[4] ? parsed : localToInstant(parsed);
  }
  return completed ?? (createdAt ? Date.parse(createdAt) : NaN);
}

export function dealReportingDirection(category: string | null, clientTable: string | null | undefined) {
  const value = category?.trim().toLowerCase();
  return catalogDirection(value) ??
    (value === "аренда" ? "arenda" : value === "продажа" ? "pokupka" : null) ??
    (clientTable === "clients_arenda" ? "arenda" : clientTable === "clients_prodaja" ? "pokupka" : null);
}
