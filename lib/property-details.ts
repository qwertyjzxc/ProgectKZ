import { serviceClient } from "@/lib/supabase/service";

export async function propertyDetails(form: FormData, admin: boolean) {
  const fields: Record<string, unknown> = {};
  if (form.has("area_unit")) {
    const value = form.get("area_unit")?.toString() || "";
    if (!["м²", "сот", "га"].includes(value)) throw new Error("Выберите единицу площади");
    fields.area_unit = value;
  }
  if (form.has("deal_type")) {
    const value = form.get("deal_type")?.toString() || "";
    if (!["", "arenda", "pokupka", "both"].includes(value)) throw new Error("Выберите направление сделки");
    fields.deal_type = value;
    if (form.get("property_type") === "Участок" && (value === "pokupka" || value === "both")) {
      for (const key of ["plot_shape", "relief", "restrictions"]) {
        if (form.has(key)) fields[key] = form.get(key)?.toString().trim() || null;
      }
    }
    if (value === "both") {
      const sale = Number(form.get("price"));
      const rent = Number(form.get("rental_price"));
      if (!Number.isFinite(sale) || sale <= 0 || !Number.isFinite(rent) || rent <= 0) throw new Error("Укажите цену продажи и ежемесячную стоимость аренды");
      fields.rental_price = rent;
    } else fields.rental_price = null;
  }
  if (form.has("video_url")) {
    const value = form.get("video_url")?.toString().trim() || "";
    if (value) {
      try { if (new URL(value).protocol !== "https:") throw new Error(); }
      catch { throw new Error("Укажите ссылку на видео с https"); }
    }
    fields.video_url = value;
  }
  if (form.has("documents")) {
    const files = JSON.parse(form.get("documents")?.toString() || "[]");
    if (!Array.isArray(files) || files.some(file => !file || typeof file.name !== "string" || typeof file.url !== "string")) {
      throw new Error("Проверьте документы объекта");
    }
    fields.documents = JSON.stringify(files);
  }
  if (admin && form.has("broker_id")) {
    const value = form.get("broker_id")?.toString() || "";
    if (value) {
      if (!/^[1-9]\d{0,15}$/.test(value)) throw new Error("Выберите брокера");
      const { data } = await serviceClient.from("profiles").select("id").eq("id", value).eq("is_active", true).maybeSingle();
      if (!data) throw new Error("Брокер недоступен");
      fields.broker_id = data.id;
    } else fields.broker_id = null;
  }
  return fields;
}
