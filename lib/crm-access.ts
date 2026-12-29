import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/supabase/service";

export const GRANT_TABLES = ["clients_arenda", "clients_prodaja", "owners", "properties",
  "deals_kvartiry", "deals_pomescheniya", "deals_zemlya", "tasks"] as const;

export async function crmRole(userId: string): Promise<"admin" | "manager" | "user" | null> {
  const { data, error } = await serviceClient.rpc("crm_user_role", { p_user: userId });
  if (error) console.error("[crm access] role:", error.message);
  return error ? null : data;
}

export async function canAccessRecord(supabase: SupabaseClient, table: string, id: string | number) {
  const { data, error } = await supabase.rpc("crm_can_access", { p_table: table, p_id: String(id) });
  if (error) console.error("[crm access]", table, error.message);
  return !error && data === true;
}

export async function brokerProfile(name: string) {
  const { data, error } = await serviceClient.from("profiles")
    .select("id,first_name,last_name,full_name").eq("is_active", true);
  if (error) throw error;
  const matches = (data || []).filter(p =>
    ([p.first_name, p.last_name].filter(Boolean).join(" ").trim() || p.full_name) === name.trim());
  return matches.length === 1 ? matches[0].id : null;
}

// A client assignment is saved by profile id; never infer a person from
// ambiguous names. Non-admins can create clients only under their own profile.
export async function resolveClientBroker(id: unknown, userId: string, admin: boolean) {
  if (id != null && (!Number.isSafeInteger(id) || Number(id) <= 0)) return null;
  let query = serviceClient.from("profiles").select("id,first_name,last_name,full_name,username")
    .eq("is_active", true);
  if (!admin) query = query.eq("user_id", userId);
  if (id != null) query = query.eq("id", id);
  const { data, error } = await query.limit(2);
  if (error) throw error;
  if (data.length !== 1) return null;
  const profile = data[0];
  return { broker_id: profile.id, broker: [profile.first_name, profile.last_name].filter(Boolean).join(" ").trim() || profile.full_name || profile.username };
}
