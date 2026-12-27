import { serviceClient } from "@/lib/supabase/service";
import type { PropertyTitleFields } from "@/lib/property-title";
import { krishaPreview } from "@/lib/krisha-preview";
import type { KrishaListing } from "@/lib/krisha";

const text = (value: unknown, max: number) => String(value ?? "").slice(0, max);
type SavedListing = PropertyTitleFields & { title: string; owner_id: number | null; is_active?: boolean; crm_deal_status?: string; price?: number; image_url?: string; deal_type?: string };

const columns = "title,owner_id,is_active,crm_deal_status,krisha_id,prop_type,address,complex_name,district,rooms,area,price,price_text,deal_type,image_url,description,floor";

function findListing(id: number) {
  return serviceClient.from("objects").select(columns).eq("krisha_id", id).order("id").limit(1).maybeSingle();
}

// RPC создаёт запись только один раз. Заполнить пробелы можно и при повторной
// вставке ссылки. Сравнение со старым значением защищает параллельные правки.
async function completeListing(preview: KrishaListing) {
  const id = preview.krisha_id;
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: row, error } = await findListing(id);
    if (error || !row || row.is_active === false) return { object: row, error };
    const patch: Record<string, string | number> = {};
    const fields = ["title", "prop_type", "address", "complex_name", "district", "rooms", "area",
      "price", "price_text", "deal_type", "image_url", "description", "floor"] as const;
    for (const key of fields) {
      const placeholder = key === "title" && row.title === "Объявление Krisha №" + id;
      if (row[key] && !placeholder) continue;
      if (preview[key] && preview[key] !== row[key]) patch[key] = preview[key];
    }
    if (!Object.keys(patch).length) return { object: row, error: null };
    let update = serviceClient.from("objects").update(patch).eq("krisha_id", id).eq("is_active", true);
    for (const field of fields) {
      if (!(field in patch)) continue;
      update = row[field] == null ? update.is(field, null) : update.eq(field, row[field]);
    }
    const saved = await update.select(columns).maybeSingle();
    if (saved.error || saved.data) return { object: saved.data, error: saved.error };
  }
  return { object: null, error: { message: "Карточка изменилась. Обновите каталог и повторите попытку." } };
}

export async function resolveKrishaReference(id: number, listing: unknown): Promise<{
  object: SavedListing | null | undefined; error: { message: string } | null;
}> {
  const current = await serviceClient.from("objects").select(columns).eq("krisha_id", id).order("id").limit(1);
  if (current.error || !listing || typeof listing !== "object") {
    return { object: current.data?.[0], error: current.error };
  }
  const input = listing as Record<string, unknown>;
  const preview = Number(input.krisha_id) === id ? krishaPreview(id, input.preview) : null;
  if (preview && current.data?.length) return completeListing(preview);
  const l: Record<string, unknown> = preview ? { ...preview } : input;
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
  if (preview && !error && data) return completeListing(preview);
  const incomingDetails: PropertyTitleFields = { krisha_id: id, prop_type: text(l.prop_type, 40), address: text(l.address, 300),
    complex_name: text(l.complex_name, 150), district: text(l.district, 100), rooms: text(l.rooms, 40), area: text(l.area, 40) };
  return { object: data ? { ...incomingDetails, ...current.data?.[0], ...data as SavedListing } : null, error };
}
