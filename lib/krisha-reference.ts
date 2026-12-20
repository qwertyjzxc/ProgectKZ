import { serviceClient } from "@/lib/supabase/service";
import type { PropertyTitleFields } from "@/lib/property-title";

const text = (value: unknown, max: number) => String(value ?? "").slice(0, max);
type SavedListing = PropertyTitleFields & { title: string; owner_id: number | null; is_active?: boolean; crm_deal_status?: string };

export async function resolveKrishaReference(id: number, listing: unknown): Promise<{
  object: SavedListing | null | undefined; error: { message: string } | null;
}> {
  const current = await serviceClient.from("objects").select("title,owner_id,is_active,crm_deal_status,krisha_id,prop_type,address,complex_name,district,rooms,area").eq("krisha_id", id).order("id").limit(1);
  if (current.error || !listing || typeof listing !== "object") {
    return { object: current.data?.[0], error: current.error };
  }
  const l = listing as Record<string, unknown>;
  const published = typeof l.published_at === "string" ? text(l.published_at.trim(), 100) : "";
  if (current.data?.length && !published) return { object: current.data[0], error: null };
  if (Number(l.krisha_id) !== id) return { object: undefined, error: null };
  const url = String(l.krisha_url || "");
  const { data, error } = await serviceClient.rpc("remember_crm_krisha_listing", {
    p_krisha_id: id,
    p_listing: {
      owner_id: Number(l.owner_id) || null, deal_type: text(l.deal_type, 40), prop_type: text(l.prop_type, 40),
      title: text(l.title, 300), price: Math.trunc(Number(l.price) || 0), price_text: text(l.price_text, 100),
      rooms: text(l.rooms, 40), area: text(l.area, 40), floor: text(l.floor, 40),
      address: text(l.address, 300), description: text(l.description, 4000), image_url: text(l.image_url, 1000),
      krisha_url: url.startsWith("https://krisha.kz/") ? url : "https://krisha.kz/a/show/" + id,
      district: text(l.district, 100), complex_name: text(l.complex_name, 150), listing_updated: text(l.listing_updated, 60),
      published_at: published || null,
    },
  });
  const incomingDetails: PropertyTitleFields = { krisha_id: id, prop_type: text(l.prop_type, 40), address: text(l.address, 300),
    complex_name: text(l.complex_name, 150), district: text(l.district, 100), rooms: text(l.rooms, 40), area: text(l.area, 40) };
  return { object: data ? { ...incomingDetails, ...current.data?.[0], ...data as SavedListing } : null, error };
}
