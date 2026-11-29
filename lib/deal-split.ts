// Совместная сделка: делим комиссию агентства между участниками.
// Процент каждого участника считается от КОМИССИИ (не от суммы сделки);
// доля компании — остаток до 100%. Суммы пересчитываются сервером,
// клиенту доверяем только имена, роли и проценты.

export type ParticipantKind = "employee" | "external";

export interface DealParticipant {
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
  const n = typeof v === "string" ? parseFloat(v.replace(",", ".")) : Number(v);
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
      name,
      role: String(r.role ?? "").trim() || "Брокер",
      percent: toPercent(r.percent),
    });
  }
  return out;
}

// Текст ошибки или null, если разбивка корректна
export function validateParticipants(rows: DealParticipant[]): string | null {
  if (rows.length === 0) return "Добавьте хотя бы одного участника";
  for (const r of rows) {
    if (r.percent <= 0) return `Укажите процент для «${r.name}»`;
    if (r.percent > 100) return `Процент для «${r.name}» не может быть больше 100`;
  }
  const total = rows.reduce((a, r) => a + r.percent, 0);
  if (total > 100 + 1e-9) return "Сумма процентов участников больше 100%";
  return null;
}

// Считает суммы участников и долю компании. Сумма всех частей ровно равна комиссии:
// доля компании — остаток после округлённых сумм участников.
export function computeSplit(commission: number, participants: DealParticipant[]): CommissionSplit {
  const c = Number.isFinite(commission) && commission > 0 ? commission : 0;
  const rows: SplitRow[] = participants.map(p => ({ ...p, amount: round2((c * p.percent) / 100) }));
  const totalPercent = participants.reduce((a, p) => a + p.percent, 0);
  const paid = rows.reduce((a, r) => a + r.amount, 0);
  return {
    participants: rows,
    company_percent: round2(Math.max(0, 100 - totalPercent)),
    company_amount: round2(Math.max(0, c - paid)),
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
