export function normalizeContractStatus(value: unknown): string {
  const status = typeof value === "string" ? value.trim() : "";
  return !status || /^(?:не указан[ао]?|неподписан)$/i.test(status) ? "Не подписан" : status;
}
