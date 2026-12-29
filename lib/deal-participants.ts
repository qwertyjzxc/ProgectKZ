import { serviceClient } from "@/lib/supabase/service";
import type { DealParticipant } from "./deal-split";

// Resolve the historical name on the server. Recalculating an existing split
// leaves its original names intact, even if a profile is no longer active.
export async function resolveDealParticipants(parts: DealParticipant[]) {
  const staff = parts.filter(row => row.kind === "employee");
  if (!staff.length) return null;
  if (staff.some(row => !row.profile_id)) return "Выберите сотрудника из списка";
  const ids = [...new Set(staff.map(row => row.profile_id!))];
  const { data, error } = await serviceClient.from("profiles")
    .select("id,first_name,last_name,full_name").eq("is_active", true).in("id", ids);
  if (error) return "Не удалось проверить участников сделки";
  for (const row of staff) {
    const profile = data.find(person => person.id === row.profile_id);
    const name = profile && ([profile.first_name, profile.last_name].filter(Boolean).join(" ").trim() || profile.full_name);
    if (!name) return "Сотрудник недоступен. Обновите список участников";
    row.name = name;
  }
  return null;
}
