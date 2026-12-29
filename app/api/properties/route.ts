import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { requireUser, requireAdmin, forbidden } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";
import { crmRole } from "@/lib/crm-access";
import { propertyDetails } from "@/lib/property-details";
import { propertyDisplayTitle } from "@/lib/property-title";
import { propertyCatalogue, propertyOptions } from "@/lib/property-catalogue";
import { assertAttachmentLinks } from "@/lib/attachment-access";
import { notifyAll, getActorUserId } from "@/lib/notify";
import { propertyListLink } from "@/lib/notify-links";
import { uploadPropertyPhotos, propertyUploadedPhotoUrls } from "@/lib/property-photo-upload";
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
  const offset = Number(request.nextUrl.searchParams.get("offset") || 0);
  if (!Number.isSafeInteger(offset) || offset < 0) return NextResponse.json({ error: "Неверная страница" }, { status: 400 });
  const params = request.nextUrl.searchParams;
  if (!id && params.get("catalogue") === "options") {
    try {
      const [cities, buildings] = await Promise.all([
        propertyOptions(supabase, "city"), propertyOptions(supabase, "building_type"),
      ]);
      return NextResponse.json({ cities, buildings });
    } catch {
      return NextResponse.json({ error: "Не удалось загрузить варианты фильтров" }, { status: 500 });
    }
  }
  let query = !id && params.get("catalogue") === "1"
    ? propertyCatalogue(supabase, params)
    : supabase.from("properties").select("*", offset ? {} : { count: "exact" });
  if (id !== null) query = query.eq("id", id);
  const { data, error, count } = await query.order("created_at", { ascending: false }).order("id").range(offset, offset + limit - 1);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data, { headers: count == null ? undefined : { "X-Total-Count": String(count) } });
}

export async function DELETE(request: NextRequest) {
  const gate = await requireAdmin();
  if (gate.denied) return gate.denied;
  const { ids } = await request.json();
  if (!Array.isArray(ids) || ids.length === 0) return NextResponse.json({ error: "Выберите объекты для архива" }, { status: 400 });

  const { data, error } = await serviceClient.from("properties").update({ status: "Неактивно" })
    .in("id", ids).or("status.is.null,status.not.in.(Неактивно,Сдано)").select("id,title");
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
  const selectedOwnerId = formData.get("owner_id");
  let ownerLink = {};
  if (selectedOwnerId !== null) {
    const ownerId = Number(selectedOwnerId);
    if (!Number.isSafeInteger(ownerId) || ownerId < 1) return NextResponse.json({ error: "Выберите собственника" }, { status: 400 });
    const { data: owner, error } = await supabase.from("owners").select("id,status").eq("id", ownerId).maybeSingle();
    if (error) return NextResponse.json({ error: "Не удалось проверить собственника" }, { status: 500 });
    if (!owner || owner.status === "archived") return forbidden();
    ownerLink = { crm_owner_table: "owners", crm_owner_id: owner.id };
  }
  let details;
  try {
    details = await propertyDetails(formData, role === "admin");
    assertAttachmentLinks(user.id, details.documents);
  }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : "Проверьте данные объекта" }, { status: 400 }); }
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
  const title = propertyDisplayTitle({ property_type: propertyType, rooms, area, address, district, city, complex_name: complexName, area_unit: details.area_unit });
  const bathroom = formData.get("bathroom")?.toString() || "";
  const ceilingHeight = parseFloat(formData.get("ceiling_height")?.toString() || "0") || null;
  const description = formData.get("description")?.toString() || "";
  const status = formData.get("status")?.toString() || "Активно";
  const contractNumber = formData.get("contract_number")?.toString() || "";
  const paymentMethod = formData.get("payment_method")?.toString() || "";
  const contacts = formData.get("contacts")?.toString() || "";

  let photoUrls: string[];
  try {
    photoUrls = propertyUploadedPhotoUrls(supabase, user.id, formData.getAll("photo_paths"));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Некорректные фотографии" }, { status: 400 });
  }
  const uploaded = await uploadPropertyPhotos(supabase, user.id, formData.getAll("images"));
  if (uploaded.error) return NextResponse.json({ error: uploaded.error }, { status: uploaded.status });
  const imageUrls = [...photoUrls, ...uploaded.urls];
  const mainImage = imageUrls[0] || "";
  const { data, error } = await serviceClient.from("properties").insert({ creator_id: user.id, ...details, ...ownerLink,
    title, price, property_type: propertyType, rooms, address, district, city, building_type: buildingType, complex_name: complexName, year_built: yearBuilt, area, bathroom, ceiling_height: ceilingHeight, description, status, contract_number: contractNumber, payment_method: paymentMethod, contacts, image_url: mainImage, image_urls: imageUrls }).select().single();
    if (error) {
      await uploaded.discard();
      return NextResponse.json({ error: error.message }, { status: 500 });
    }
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
