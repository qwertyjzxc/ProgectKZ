import { serviceClient } from "@/lib/supabase/service";

interface PhoneVisibility {
  isAdmin: boolean;
  profileIds: Set<number>;
}

// The route has already verified the user. Re-read active memberships so that
// role changes take effect immediately, even across different server instances.
export async function getPhoneVisibility(userId: string): Promise<PhoneVisibility> {
  const hidden = { isAdmin: false, profileIds: new Set<number>() };
  const [own, links] = await Promise.all([
    serviceClient.from("profiles").select("id,role").eq("user_id", userId).eq("is_active", true),
    serviceClient.from("profile_links").select("profile_id").eq("user_id", userId),
  ]);
  if (own.error || !own.data?.length) return hidden;
  const isAdmin = own.data.some(profile => profile.role === "admin");
  const profileIds = new Set<number>(own.data.map(profile => Number(profile.id)));
  if (!isAdmin && links.data?.length) {
    const linked = await serviceClient.from("profiles").select("id")
      .in("id", links.data.map(link => link.profile_id)).eq("is_active", true);
    for (const profile of linked.data ?? []) profileIds.add(Number(profile.id));
  }
  return { isAdmin, profileIds };
}

export function canSeePhone(brokerId: number | undefined, vis: PhoneVisibility): boolean {
  return vis.isAdmin || (brokerId !== undefined && vis.profileIds.has(brokerId));
}
