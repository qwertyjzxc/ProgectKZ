// Совместная сделка: делим комиссию агентства между участниками.
// Процент каждого участника считается от КОМИССИИ (не от суммы сделки);
// доля компании — остаток до 100%. Суммы пересчитываются сервером,
// клиенту доверяем только имена, роли и проценты.

export type ParticipantKind = "employee" | "external";

export interface DealParticipant {
  profile_id?: number;
  kind: ParticipantKind;
  name: string;
  role: string;
  percent: number;
}

export interface SplitRow extends DealParticipant {
  amount: number;
}

export interface CommissionSplit {
  participants: SplitRow[];
  company_percent: number;
  company_amount: number;
}

export const PARTICIPANT_ROLES = ["Брокер", "Партнёр", "Другое"];

const round2 = (n: number) => Math.round(n * 100) / 100;

function toPercent(v: unknown): number {
  if (typeof v === "string" && !/^\d+(?:[.,]\d+)?$/.test(v.trim())) return 0;
  const n = typeof v === "string" ? Number(v.replace(",", ".")) : typeof v === "number" ? v : 0;
  return Number.isFinite(n) ? n : 0;
}

// Приводит сырой ввод к списку участников: обрезает пробелы, убирает пустые строки
export function cleanParticipants(raw: unknown): DealParticipant[] {
  if (!Array.isArray(raw)) return [];
  const out: DealParticipant[] = [];
  for (const r of raw as Array<Record<string, unknown>>) {
    if (!r || typeof r !== "object") continue;
    const name = String(r.name ?? "").trim();
    if (!name) continue;
    out.push({
      kind: r.kind === "external" ? "external" : "employee",
      ...(r.kind !== "external" && Number.isSafeInteger(r.profile_id) && Number(r.profile_id) > 0
        ? { profile_id: Number(r.profile_id) } : {}),
      name,
      role: String(r.role ?? "").trim() || "Брокер",
      percent: toPercent(r.percent),
    });
  }
  return out;
}

// Текст ошибки или null, если разбивка корректна
export function validateParticipants(rows: DealParticipant[], input: unknown = rows): string | null {
  if (!Array.isArray(input) || input.length !== rows.length) return "Заполните всех участников или удалите пустые строки";
  const seen = new Set<string>();
  if (rows.length === 0) return "Добавьте первого и второго участника";
  for (const r of rows) {
    const key = r.kind === "employee" && r.profile_id ? "id:" + r.profile_id
      : r.kind + ":" + r.name.trim().toLowerCase().replace(/\s+/g, " ");
    if (seen.has(key)) return "Участник указан дважды: " + r.name;
    seen.add(key);
    if (!Number.isFinite(r.percent) || r.percent <= 0) return `Укажите процент для «${r.name}»`;
    if (round2(r.percent) !== r.percent) return "Укажите процент с точностью до сотых";
    if (r.percent > 100) return `Процент для «${r.name}» не может быть больше 100`;
  }
  if (rows.length < 2) return "Для совместной сделки укажите минимум двух участников и их доли";
  const total = rows.reduce((a, r) => a + r.percent, 0);
  if (total > 100 + 1e-9) return "Сумма процентов участников больше 100%";
  return null;
}

// Распределяем целые тиыны методом наибольших остатков. При равенстве
// остатков решает порядок в форме. Компания тоже участвует в округлении.
export function computeSplit(commission: number, participants: DealParticipant[]): CommissionSplit {
  const cents = Number.isFinite(commission) && commission > 0 ? Math.round(commission * 100) : 0;
  const percentages = participants.map(p => Number.isFinite(p.percent) ? Math.max(0, p.percent) : 0);
  const total = percentages.reduce((a, b) => a + b, 0);
  const company = Math.max(0, 100 - total);
  const portions = [...percentages, company].map((percent, index) => {
    const exact = cents * (percent / Math.max(100, total));
    return { index, amount: Math.floor(exact), fraction: exact - Math.floor(exact) };
  });
  const remaining = cents - portions.reduce((sum, p) => sum + p.amount, 0);
  const ranked = [...portions].sort((a, b) => b.fraction - a.fraction || a.index - b.index);
  for (const part of ranked.slice(0, Math.max(0, remaining))) part.amount++;
  return {
    participants: participants.map((p, index) => ({ ...p, amount: portions[index].amount / 100 })),
    company_percent: round2(company),
    company_amount: portions[participants.length].amount / 100,
  };
}

// Читает сохранённую разбивку из строки сделки (jsonb или JSON-строка); нет данных — null
export function parseSplit(raw: unknown): CommissionSplit | null {
  let v = raw;
  if (typeof v === "string") {
    try { v = JSON.parse(v); } catch { return null; }
  }
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const rows = Array.isArray(o.participants) ? (o.participants as Array<Record<string, unknown>>) : [];
  const participants: SplitRow[] = [];
  for (const r of rows) {
    const name = String(r?.name ?? "").trim();
    if (!name) continue;
    participants.push({
      kind: r.kind === "external" ? "external" : "employee",
      ...(r.kind !== "external" && Number.isSafeInteger(r.profile_id) && Number(r.profile_id) > 0
        ? { profile_id: Number(r.profile_id) } : {}),
      name,
      role: String(r.role ?? "") || "Брокер",
      percent: toPercent(r.percent),
      amount: toPercent(r.amount),
    });
  }
  if (participants.length === 0) return null;
  return { participants, company_percent: toPercent(o.company_percent), company_amount: toPercent(o.company_amount) };
}

// Кому и сколько комиссии засчитать в аналитике по брокерам.
// Совместная сделка — по долям участников; обычная — всё основному брокеру.
export function creditShares(commission: number, broker: string, splitRaw: unknown): Array<{ name: string; amount: number }> {
  const split = parseSplit(splitRaw);
  if (split) return split.participants.map(p => ({ name: p.name, amount: p.amount }));
  const name = (broker || "").trim();
  return name ? [{ name, amount: commission }] : [];
}
