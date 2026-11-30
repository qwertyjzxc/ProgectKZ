import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { requireUser, requireAdmin, forbidden } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";
import { crmRole } from "@/lib/crm-access";
import { propertyDetails } from "@/lib/property-details";
import { assertAttachmentLinks } from "@/lib/attachment-access";
import { notifyAll, getActorUserId } from "@/lib/notify";
import { propertyListLink } from "@/lib/notify-links";
import { toWebp } from "@/lib/image-convert";
import { insertWithColumnFallback } from "@/lib/supabase-column-fallback";
import { logActivity, buildChanges } from "@/lib/activity";

export async function GET(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const { supabase } = gate;
  const id = request.nextUrl.searchParams.get("id");
  if (id !== null && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
    return NextResponse.json({ error: "Некорректный ID объекта" }, { status: 400 });
  }
  // Защита от выгрузки всей таблицы целиком при росте данных
  const limit = Math.min(1000, Math.max(1, parseInt(request.nextUrl.searchParams.get("limit") || "1000", 10) || 1000));
  let query = supabase.from("properties").select("*");
  if (id !== null) query = query.eq("id", id);
  const { data, error } = await query.order("created_at", { ascending: false }).limit(limit);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

export async function DELETE(request: NextRequest) {
  const gate = await requireAdmin();
  if (gate.denied) return gate.denied;
  const { ids } = await request.json();
  if (!Array.isArray(ids) || ids.length === 0) return NextResponse.json({ error: "Выберите объекты для архива" }, { status: 400 });

  const { data, error } = await serviceClient.from("properties").update({ status: "Неактивно" })
    .in("id", ids).or("status.is.null,status.neq.Неактивно").select("id,title");
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!data.length) return NextResponse.json({ success: true, archived: 0 });
  after(() => Promise.all([
    logActivity(data.map(row => ({
      client_table: "properties",
      client_id: row.id,
      client_name: row.title || "",
      action: "event",
      message: "Перенёс объект в архив",
    }))),
    notifyAll({
      key: "objects_delete",
      message: data.length === 1 ? "Объект перенесён в архив" : `Объектов перенесено в архив: ${data.length}`,
      related_to: "/dashboard/ours",
      actorUserId: gate.user.id,
    }),
  ]).then(() => {}));
  return NextResponse.json({ success: true, archived: data.length });
}

export async function POST(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const { supabase, user } = gate;
  const role = await crmRole(user.id);
  if (!role) return forbidden();

  const formData = await request.formData();
  let details;
  try {
    details = await propertyDetails(formData, role === "admin");
    assertAttachmentLinks(user.id, details.documents);
  }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Проверьте данные объекта" }, { status: 400 }); }
  const title = formData.get("title")?.toString() || "";
  const price = parseFloat(formData.get("price")?.toString() || "0");
  const propertyType = formData.get("property_type")?.toString() || "";
  const rooms = parseInt(formData.get("rooms")?.toString() || "0") || null;
  const address = formData.get("address")?.toString() || "";
  const district = formData.get("district")?.toString() || "";
  const city = formData.get("city")?.toString() || "";
  const buildingType = formData.get("building_type")?.toString() || "";
  const complexName = formData.get("complex_name")?.toString() || "";
  const yearBuilt = parseInt(formData.get("year_built")?.toString() || "0") || null;
  const area = parseFloat(formData.get("area")?.toString() || "0") || null;
  const bathroom = formData.get("bathroom")?.toString() || "";
  const ceilingHeight = parseFloat(formData.get("ceiling_height")?.toString() || "0") || null;
  const description = formData.get("description")?.toString() || "";
  const status = formData.get("status")?.toString() || "Активно";
  const contractNumber = formData.get("contract_number")?.toString() || "";
  const paymentMethod = formData.get("payment_method")?.toString() || "";
  const contacts = formData.get("contacts")?.toString() || "";

  const files = formData.getAll("images") as File[];
  const imageUrls: string[] = [];
  for (const f of files) {
    if (f && f.size > 0) {
      const arrayBuffer = await f.arrayBuffer();
      // Фото жмём в WebP один раз здесь, а не при каждом просмотре
      const converted = await toWebp(Buffer.from(arrayBuffer));
      const ext = converted.ext || f.name.split(".").pop() || "jpg";
      const fileName = `${user.id}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}.${ext}`;
      const { error: uploadError } = await supabase.storage.from("property-images").upload(fileName, converted.buffer, { contentType: converted.contentType || f.type, upsert: false });
      if (!uploadError) { const { data: urlData } = supabase.storage.from("property-images").getPublicUrl(fileName); imageUrls.push(urlData.publicUrl); }
    }
  }
  const mainImage = imageUrls[0] || "";
  // insertWithColumnFallback: пока миграция properties-district не применена, поле сбросится, а не сломает создание
  const { data, error } = await serviceClient.from("properties").insert({ creator_id: user.id, ...details,
    title, price, property_type: propertyType, rooms, address, district, city, building_type: buildingType, complex_name: complexName, year_built: yearBuilt, area, bathroom, ceiling_height: ceilingHeight, description, status, contract_number: contractNumber, payment_method: paymentMethod, contacts, image_url: mainImage, image_urls: imageUrls }).select().single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    const created = data;
    const link = propertyListLink(data.id);
    after(async () => {
      const actorUserId = await getActorUserId(supabase);
      await Promise.all([
        logActivity({
          client_table: "properties",
          client_id: created.id,
          client_name: created.title || "",
          action: "create",
          message: "Добавил объект",
          changes: buildChanges({}, created as Record<string, unknown>),
        }),
        notifyAll({
          key: "objects_create",
          message: "Новый объект: «" + (created.title || "") + "»",
          related_to: link,
          // id объекта — UUID, в related_id (int) не влезает
          related_id: null,
          actorUserId,
        }),
      ]);
    });
    return NextResponse.json(data, { status: 201 });
}
