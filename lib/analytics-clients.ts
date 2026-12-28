import { activeClientStatus, CLIENT_FUNNEL_STATUSES } from "./client-status";
import { normalizeClientSource } from "./client-source";

type Count = { label: string; count: number };

function combine(rows: Count[], normalize: (value: string) => string) {
  const groups = new Map<string, Count>();
  for (const row of rows) {
    const label = normalize(row.label.trim());
    const key = label.toLowerCase();
    const group = groups.get(key) ?? { label, count: 0 };
    group.count += row.count;
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function reportStatuses(rows: Count[]) {
  const order: readonly string[] = CLIENT_FUNNEL_STATUSES;
  const rank = (label: string) => {
    const index = order.indexOf(label);
    return index < 0 ? order.length : index;
  };
  return combine(rows, value => activeClientStatus(value) || "Без статуса")
    .sort((a, b) => rank(a.label) - rank(b.label));
}

export function reportSources(rows: Count[]) {
  return combine(rows, value => {
    const label = normalizeClientSource(value);
    return !label || /^не указан$/i.test(label) ? "Не указан" : label;
  }).sort((a, b) => b.count - a.count);
}
