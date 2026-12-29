export function formatContractNumber(number: number) {
  return "№" + String(number).padStart(4, "0");
}

// The trigger checks automatically suggested numbers against the latest
// committed high-water mark. A stale suggestion must not fill a gap.
export function contractForWrite(value: unknown, automatic: unknown) {
  if (typeof value !== "string") return value;
  const number = value.trim();
  if (automatic === true && /^№[0-9]{4,12}$/.test(number)) return "@crm-next:" + number;
  return value;
}
