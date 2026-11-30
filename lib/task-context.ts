const TABLE_KINDS = {
  clients_arenda: "Клиент", clients_prodaja: "Клиент",
  owners: "Собственник",
  properties: "Объект", objects: "Объект",
  deals_kvartiry: "Сделка", deals_pomescheniya: "Сделка", deals_zemlya: "Сделка",
} as const;

export type TaskContextTable = keyof typeof TABLE_KINDS;
export type TaskContextKind = (typeof TABLE_KINDS)[TaskContextTable];
export interface TaskContext { table: TaskContextTable; id: string }
export type TaskReference = {
  entity_table?: string | null; entity_id?: string | null;
  client_table?: string | null; client_id?: string | number | null;
};

export const TASK_CONTEXT_KINDS = ["Клиент", "Собственник", "Объект", "Сделка"] as const;

export function parseTaskContext(table: unknown, id: unknown): TaskContext | null {
  if (typeof table !== "string" || !Object.hasOwn(TABLE_KINDS, table)) return null;
  const value = typeof id === "string" || typeof id === "number" ? String(id) : "";
  const valid = table === "properties"
    ? /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)
    : /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value));
  return valid ? { table: table as TaskContextTable, id: value.toLowerCase() } : null;
}

export function taskContextOf(task: TaskReference) {
  return parseTaskContext(task.entity_table, task.entity_id) || parseTaskContext(task.client_table, task.client_id);
}

export function taskContextLabel(ref: TaskContext) { return TABLE_KINDS[ref.table]; }
