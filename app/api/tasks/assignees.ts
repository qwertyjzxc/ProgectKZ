import type { SupabaseClient } from "@supabase/supabase-js";

export function parseAssignees(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null;
  const ids = new Set<number>();
  for (const raw of value) {
    if (typeof raw !== "number" && !(typeof raw === "string" && /^\d+$/.test(raw))) return null;
    const id = Number(raw);
    if (!Number.isSafeInteger(id) || id < 1) return null;
    ids.add(id);
  }
  return [...ids];
}

// Ограничение PostgREST применяется к связям отдельно от списка задач.
export async function readAssignees(db: SupabaseClient, ids: number[]) {
  const result = new Map<number, number[]>();
  for (let start = 0; start < ids.length; start += 250) {
    const batch = ids.slice(start, start + 250);
    let offset = 0;
    do {
      const { data, error, count } = await db.from("task_assignees")
        .select("task_id,assignee_id", { count: "exact" })
        .in("task_id", batch).order("task_id").order("assignee_id").range(offset, offset + 499);
      if (error || count === null || (!data?.length && offset < count)) {
        console.error("[tasks] Не удалось загрузить назначения", error?.code);
        return null;
      }
      for (const row of data ?? []) {
        const current = result.get(row.task_id);
        if (current) current.push(row.assignee_id);
        else result.set(row.task_id, [row.assignee_id]);
      }
      offset += data?.length ?? 0;
      if (offset >= count) break;
    } while (true);
  }
  return result;
}
