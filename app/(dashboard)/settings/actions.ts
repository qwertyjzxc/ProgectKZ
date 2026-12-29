"use server";

import { createClient } from "@/lib/supabase/server";
import { serviceClient } from "@/lib/supabase/service";
import { encryptSecret } from "@/lib/crypto";

async function getLinkedProfileIds(userId: string): Promise<number[]> {
  const { data } = await serviceClient.from("profile_links").select("profile_id").eq("user_id", userId);
  return (data || []).map(l => l.profile_id as number);
}

export async function updateMyProfile(data: {
  profileId: number;
  first_name: string;
  last_name: string;
  phone: string;
  email: string;
  username?: string;
}) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Не авторизован" };

  const { data: target } = await serviceClient
    .from("profiles")
    .select("id, user_id, role, username, email, first_name, last_name, full_name, phone")
    .eq("id", data.profileId)
    .single();
  if (!target) return { error: "Профиль не найден" };

  const ownerId = (target.user_id as string) || "";
  let hasAccess = !!ownerId && ownerId === user.id;
  if (!hasAccess) {
    const linkedIds = await getLinkedProfileIds(user.id);
    hasAccess = linkedIds.includes(data.profileId);
  }
  if (!hasAccess) return { error: "Нет доступа к этому профилю" };
  const full_name = (data.first_name + " " + data.last_name).trim();
  const updateFields: { first_name: string; last_name: string; full_name: string; phone: string; email?: string; username?: string } = {
    first_name: data.first_name,
    last_name: data.last_name,
    full_name,
    phone: data.phone,
  };

  if (data.username && target.role === "admin" && data.username.trim() !== (target.username || "")) {
    updateFields.username = data.username.trim();
  }

  if (!data.email.trim() && target.email && !target.email.toLowerCase().endsWith("@crm.local")) {
    return { error: "Для входа нужен адрес почты. Укажите новый адрес или оставьте текущий." };
  }
  const emailChanged = !!data.email && data.email !== (target.email || "");
  if (emailChanged) updateFields.email = data.email;

  const { error: profileError } = await serviceClient
    .from("profiles")
    .update(updateFields)
    .eq("id", target.id);

  if (profileError) return { error: profileError.message };

  if (ownerId && (emailChanged || updateFields.username)) {
    const syncAuth = async () => {
      const changes: { email?: string; user_metadata?: Record<string, unknown> } = {};
      if (emailChanged) changes.email = data.email;
      if (updateFields.username) {
        const { data: authUser, error } = await serviceClient.auth.admin.getUserById(ownerId);
        if (error || !authUser.user) return false;
        changes.user_metadata = { ...authUser.user.user_metadata, username: updateFields.username };
      }
      const { error } = await serviceClient.auth.admin.updateUserById(ownerId, changes);
      return !error;
    };
    if (!await syncAuth().catch(() => false)) {
      // Restore only the version we just wrote. Do not overwrite another edit.
      const previous = {
        first_name: target.first_name, last_name: target.last_name,
        full_name: target.full_name, phone: target.phone,
        ...(emailChanged ? { email: target.email } : {}),
        ...(updateFields.username ? { username: target.username } : {}),
      };
      const restored = await serviceClient.from("profiles").update(previous)
        .eq("id", target.id).match(updateFields).select("id").maybeSingle();
      return { error: restored.error || !restored.data
        ? "Не удалось согласовать профиль с данными входа. Обновите страницу и проверьте профиль."
        : "Изменения отменены. Проверьте адрес почты и логин." };
    }
  }

  return { success: true };
}

export async function changeMyPassword(password: string) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Не авторизован" };
  if (!password || password.length < 6) return { error: "Пароль должен быть не короче 6 символов" };
  const { error } = await supabase.auth.updateUser({ password });
  if (error) return { error: error.message };
  await serviceClient.from("profiles").update({ password_enc: encryptSecret(password) }).eq("user_id", user.id);
  return { success: true };
}

const NOTIFICATION_KEYS = [
  "clients_create",
  "clients_update",
  "clients_delete",
  "deals_create",
  "deals_update",
  "deals_delete",
  "objects_create",
  "objects_update",
  "objects_delete",
];

export async function updateNotificationSettings(profileId: number, settings: Record<string, boolean>) {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: "Не авторизован" };

  const { data: target } = await serviceClient
    .from("profiles")
    .select("id, user_id, role, notification_settings")
    .eq("is_active", true)
    .eq("id", profileId)
    .single();
  if (!target) return { error: "Профиль не найден" };

  const ownerId = (target.user_id as string) || "";
  let hasAccess = !!ownerId && ownerId === user.id;
  if (!hasAccess) {
    const linkedIds = await getLinkedProfileIds(user.id);
    hasAccess = linkedIds.includes(profileId);
  }
  if (!hasAccess) return { error: "Нет доступа к этому профилю" };

  if (!["admin", "manager"].includes(target.role)) return { error: "Нет доступа к рассылке" };
  const clean: Record<string, boolean> = { ...(target.notification_settings ?? {}) };
  for (const key of NOTIFICATION_KEYS) {
    if (typeof settings[key] === "boolean") clean[key] = settings[key];
  }

  const { error } = await serviceClient
    .from("profiles")
    .update({ notification_settings: clean })
    .eq("id", profileId);
  if (error) return { error: error.message };
  return { success: true };
}
