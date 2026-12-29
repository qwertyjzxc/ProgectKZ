// CRM money inputs use whole tenge. Ignore only zero fractional digits,
// never concatenate them with the integer portion of a pasted amount.
export function wholeTenge(raw: string): string | null {
  const cleaned = raw.trim().replace(/\s*(?:₸|тг\.?|KZT)$/iu, "").replace(/\s+/g, "");
  if (!cleaned) return raw.trim() ? null : "";
  const parts = /^(\d+)(?:[,.]0{1,2})?$/.exec(cleaned);
  return parts && Number.isSafeInteger(Number(parts[1])) ? parts[1] : null;
}

export function clientBudgetError(min: unknown, max: unknown): string | null {
  if ([min, max].some(value => value != null && (!Number.isSafeInteger(value) || Number(value) < 0))) {
    return "Укажите бюджет в целых тенге";
  }
  if (Number(max) > 0 && Number(min) > Number(max)) return "Бюджет «от» не может превышать бюджет «до»";
  return null;
}
