import { parseDueMs } from "./almaty";

const DAY_END_MS = 86_399_999;

export function analyticsDayBound(raw: string, endOfDay = false): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!match) return null;
  const [, year, month, day] = match;
  const date = Date.UTC(Number(year), Number(month) - 1, Number(day));
  if (new Date(date).toISOString().slice(0, 10) !== match[0]) return null;
  return date - 5 * 3600_000 + (endOfDay ? DAY_END_MS : 0);
}

export function dealReportingTime(completionDate: string | null | undefined, createdAt: string | null): number {
  const raw = completionDate?.trim() ?? "";
  const legacy = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s+(\d{2}:\d{2}))?$/.exec(raw);
  const day = legacy ? `${legacy[3]}-${legacy[2].padStart(2, "0")}-${legacy[1].padStart(2, "0")}` : raw;
  const iso = legacy?.[4] ? day + "T" + legacy[4] : day;
  const completed = analyticsDayBound(iso) ?? (/^\d{4}-\d{2}-\d{2}[T ]/.test(iso) ? parseDueMs(iso) : null);
  return completed ?? (createdAt ? Date.parse(createdAt) : NaN);
}
