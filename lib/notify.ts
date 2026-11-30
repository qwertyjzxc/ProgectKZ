import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/supabase/service";
import { PAUSED_STATUS } from "@/lib/client-status";
import { toISODate } from "@/lib/format";

export type NotifyKey =
  | "clients_create" | "clients_update" | "clients_delete"
  | "deals_create" | "deals_update" | "deals_delete"
  | "tasks_create" | "tasks_update" | "tasks_delete"
  | "objects_create" | "objects_update" | "objects_delete";

interface NotifyOpts {
  key: NotifyKey;
  message: string;
  related_to: string;
  related_id?: number | null;
  /** auth user id автора — его профили уведомление не получат */
  actorUserId?: string | null;
}

// Рассылает уведомление всем профилям, у которых включён соответствующий
// тумблер в настройках (profiles.notification_settings). Отсутствие ключа
// трактуется как "включено", чтобы не ломать поведение для старых профилей.
// Ошибки только логируются — уведомление никогда не должно ронять API.
export async function notifyAll(opts: NotifyOpts): Promise<void> {
  try {
    // Профили и связки автора независимы — параллельно, а не цепочкой.
    // Только активные: уволенным профилей уведомления не копятся.
    const [profilesRes, linksRes] = await Promise.all([
      serviceClient
        .from("profiles")
        .select("id, user_id, role, notification_settings")
        .eq("is_active", true),
      opts.actorUserId
        ? serviceClient.from("profile_links").select("profile_id").eq("user_id", opts.actorUserId)
        : Promise.resolve({ data: [] as Array<{ profile_id: number }> }),
    ]);
    const { data: profiles, error } = profilesRes;
    if (error || !profiles) {
      if (error) console.error("notifyAll profiles:", error.message);
      return;
    }

    const ownIds = new Set<number>();
    if (opts.actorUserId) {
      for (const p of profiles as Array<{ id: number; user_id: string | null }>) {
        if (p.user_id === opts.actorUserId) ownIds.add(p.id);
      }
      for (const l of linksRes.data || []) ownIds.add((l as { profile_id: number }).profile_id as number);
    }

    const targets = (profiles as Array<{ id: number; role: string | null; notification_settings: Record<string, boolean> | null }>).filter(p => {
      if (ownIds.has(p.id)) return false;
      // Уведомления о сделках — только админам
      if (p.role !== "admin" && p.role !== "manager") return false;
      const s = p.notification_settings || {};
      return s[opts.key] !== false;
    });
    if (targets.length === 0) return;

    const { error: insError } = await serviceClient.from("notifications").insert(
      targets.map(p => ({
        profile_id: p.id,
        message: opts.message,
        type: opts.key.split("_")[0],
        related_to: opts.related_to,
        related_id: opts.related_id ?? null,
      }))
    );
    if (insError) console.error("notifyAll insert:", insError.message);
  } catch (e) {
    console.error("notifyAll:", e instanceof Error ? e.message : e);
  }
}

export async function getActorUserId(
  supabase: { auth: { getUser: () => Promise<{ data: { user: { id: string } | null } }> } }
): Promise<string | null> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    return user?.id || null;
  } catch {
    return null;
  }
}

// ТЗ §5: «Приостановлен» с датой повторного контакта → автозадача.
// Ошибки только логируются — задача не должна ронять основной запрос.
export async function maybeCreateResumeTask(
  supabase: SupabaseClient,
  clientTable: string,
  row: { id: number; name?: string; broker?: string; completed?: string; resume_date?: string; reason?: string },
): Promise<void> {
  try {
    if (row.completed !== PAUSED_STATUS || !row.resume_date) return;
    const dueDate = toISODate(row.resume_date);
    if (!dueDate) return;
    const name = row.name || "";
    const task = {
      title: "Связаться повторно: " + name,
      client: name,
      description: "Автозадача: клиент приостановлен" + (row.reason ? " — " + String(row.reason) : ""),
      due_date: dueDate,
      client_id: row.id,
      client_table: clientTable,
    };
    const { data: scheduled, error: lookupError } = await supabase.from("tasks").select("id")
      .eq("client_table", clientTable).eq("client_id", row.id)
      .eq("status", "Запланировано").like("description", "Автозадача: клиент приостановлен%")
      .order("id", { ascending: false }).limit(1).maybeSingle();
    if (lookupError) throw lookupError;
    if (scheduled) {
      const { error } = await supabase.from("tasks").update(task).eq("id", scheduled.id).eq("status", "Запланировано");
      if (error) throw error;
      return;
    }

    const { data: created, error } = await supabase.from("tasks")
      .insert({ ...task, priority: "Средний", status: "Запланировано" }).select("id").single();
    if (error) throw error;
    if (!row.broker) return;

    const { data: profiles, error: profilesError } = await serviceClient.from("profiles")
      .select("id, first_name, last_name, full_name").eq("is_active", true);
    if (profilesError) throw profilesError;
    const matches = profiles.filter(profile => {
      const name = [profile.first_name, profile.last_name].filter(Boolean).join(" ").trim() || profile.full_name;
      return name === row.broker;
    });
    if (matches.length !== 1) return;
    const { error: assignmentError } = await supabase.from("task_assignees")
      .insert({ task_id: created.id, assignee_id: matches[0].id });
    if (assignmentError) throw assignmentError;
  } catch (e) {
    console.error("resume task:", e);
  }
}
