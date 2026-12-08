export function rentalDate(value: unknown): string | null {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
}

export function readRentalPeriod(startValue: unknown, endValue: unknown) {
  const start = rentalDate(startValue);
  const end = rentalDate(endValue);
  return start && end && start <= end ? { rental_start_date: start, rental_end_date: end } : null;
}

export function rentalEndAfterMonths(base: string, months: number, includeStartDay = false): string | null {
  const date = rentalDate(base);
  if (!date) return null;
  const [year, month, day] = date.split("-").map(Number);
  const targetMonth = month - 1 + months;
  const lastDay = new Date(Date.UTC(year, targetMonth + 1, 0)).getUTCDate();
  const targetDay = Math.min(lastDay, day - (includeStartDay ? 1 : 0));
  return rentalDate(new Date(Date.UTC(year, targetMonth, targetDay)).toISOString().slice(0, 10));
}

type RentalPeriod = {
  rental_start_date?: string | null;
  rental_end_date?: string | null;
  rental_released_at?: string | null;
};

export function rentalStatus(period: RentalPeriod, today: string): "scheduled" | "active" | "ended" | "undated" {
  if (period.rental_released_at || (period.rental_end_date && period.rental_end_date < today)) return "ended";
  if (!period.rental_start_date || !period.rental_end_date) return "undated";
  return period.rental_start_date > today ? "scheduled" : "active";
}

export function isRentalEndingSoon(period: RentalPeriod, today: string, days: number): boolean {
  const end = rentalDate(period.rental_end_date);
  if (!end || rentalStatus(period, today) !== "active") return false;
  const daysUntilEnd = (Date.parse(end) - Date.parse(today)) / 86_400_000;
  return daysUntilEnd >= 0 && daysUntilEnd <= days;
}

export const RENTAL_STATUS_LABELS = {
  scheduled: "Запланирована",
  active: "Аренда действует",
  ended: "Аренда завершена",
  undated: "Срок не указан",
} as const;
