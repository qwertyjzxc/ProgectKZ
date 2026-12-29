import { NextRequest, NextResponse } from "next/server";
import { after } from "next/server";
import { requireUser, requireAdmin, forbidden } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";
import { canAccessRecord, crmRole } from "@/lib/crm-access";
import { propertyDetails } from "@/lib/property-details";
import { propertyDisplayTitle } from "@/lib/property-title";
import { assertAttachmentLinks } from "@/lib/attachment-access";
import { notifyAll } from "@/lib/notify";
import { propertyListLink } from "@/lib/notify-links";
import { uploadPropertyPhotos, propertyUploadedPhotoUrls } from "@/lib/property-photo-upload";
import { propertyPhotoUrls } from "@/lib/property-photos";
import { logActivity, buildChanges, buildUpdateMessage } from "@/lib/activity";

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const { supabase, user } = gate;
  const { id } = await params;
  if (!await canAccessRecord(supabase, "properties", id)) return forbidden();
  const { data: existing, error: readError } = await supabase.from("properties").select("*").eq("id", id).maybeSingle();
  if (readError) return NextResponse.json({ error: readError.message }, { status: 500 });
  if (!existing) return NextResponse.json({ error: "Объект не найден" }, { status: 404 });
  const formData = await request.formData();
  const selectedOwnerId = formData.get("owner_id");
  let ownerLink = {};
  if (selectedOwnerId !== null) {
    if (existing.crm_owner_id != null) return NextResponse.json({ error: "Объект уже связан с собственником" }, { status: 409 });
    const ownerId = Number(selectedOwnerId);
    if (!Number.isSafeInteger(ownerId) || ownerId < 1) return NextResponse.json({ error: "Выберите собственника" }, { status: 400 });
    const { data: owner, error } = await supabase.from("owners").select("id,status").eq("id", ownerId).maybeSingle();
    if (error) return NextResponse.json({ error: "Не удалось проверить собственника" }, { status: 500 });
    if (!owner || owner.status === "archived") return forbidden();
    ownerLink = { crm_owner_table: "owners", crm_owner_id: owner.id };
  }
  const isAdmin = await crmRole(user.id) === "admin";
  let details;
  try {
    details = await propertyDetails(formData, isAdmin);
    assertAttachmentLinks(user.id, details.documents, existing.documents);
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
  const previousStatus = formData.get("previous_status")?.toString();
  if (previousStatus !== undefined && previousStatus !== (existing.status || "")) {
    return NextResponse.json({ error: "Статус объекта изменился. Откройте карточку заново." }, { status: 409 });
  }
  if (existing.status === "Сдано" && (status !== existing.status || (details.deal_type !== undefined && details.deal_type !== (existing.deal_type ?? "")))) {
    return NextResponse.json({ error: "Объект сдан. Сначала освободите его через карточку объекта." }, { status: 409 });
  }
  if (!isAdmin && status !== existing.status && (status === "Неактивно" || existing.status === "Неактивно")) return forbidden();
  const contractNumber = formData.get("contract_number")?.toString() || "";
  const paymentMethod = formData.get("payment_method")?.toString() || "";
  const contacts = formData.get("contacts")?.toString() || "";
  const removed = new Set(formData.getAll("removed_images"));
  let photoUrls: string[];
  try {
    photoUrls = propertyUploadedPhotoUrls(supabase, user.id, formData.getAll("photo_paths"));
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Некорректные фотографии" }, { status: 400 });
  }
  const uploaded = await uploadPropertyPhotos(supabase, user.id, formData.getAll("images"));
  if (uploaded.error) return NextResponse.json({ error: uploaded.error }, { status: uploaded.status });
  const newPhotos = [...photoUrls, ...uploaded.urls];
  const photosChanged = removed.size > 0 || newPhotos.length > 0;
  const updateData: Record<string, unknown> = { title, price, property_type: propertyType, rooms, address, district, city, building_type: buildingType, complex_name: complexName, year_built: yearBuilt, area, bathroom, ceiling_height: ceilingHeight, description, status, contract_number: contractNumber, payment_method: paymentMethod, contacts };
  Object.assign(updateData, details);
  Object.assign(updateData, ownerLink);
  if (photosChanged) {
    const retained = propertyPhotoUrls(existing.image_url, existing.image_urls).filter(url => !removed.has(url));
    const photos = [...new Set([...retained, ...newPhotos])];
    updateData.image_url = photos[0] || "";
    updateData.image_urls = photos;
  }
  let update = serviceClient.from("properties").update(updateData).eq("id", id);
  if (selectedOwnerId !== null) update = update.is("crm_owner_id", null);
  update = existing.status == null ? update.is("status", null) : update.eq("status", existing.status);
  if (photosChanged) {
    update = existing.image_url == null ? update.is("image_url", null) : update.eq("image_url", existing.image_url);
    update = existing.image_urls == null
      ? update.is("image_urls", null)
      : update.filter("image_urls", "eq", JSON.stringify(existing.image_urls));
  }
  const { data, error } = await update.select("*").maybeSingle();
  if (error || !data) {
    await uploaded.discard();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ error: "Карточка изменилась. Откройте её заново." }, { status: 409 });
  }
  const updated = data;
  const link = propertyListLink(data.id);
  const changes = buildChanges(
    (existing || {}) as Record<string, unknown>,
    updated as Record<string, unknown>
  );
  after(async () => {
    await Promise.all([
      changes.length > 0
        ? logActivity({
            client_table: "properties",
            client_id: updated.id,
            client_name: updated.title || "",
            action: "update",
            message: buildUpdateMessage(changes),
            changes,
          })
        : Promise.resolve(),
      notifyAll({
        key: "objects_update",
        message: "Изменён объект: «" + (updated.title || "") + "»",
        related_to: link,
        related_id: null,
        actorUserId: user.id,
      }),
    ]);
  });
  return NextResponse.json(data);
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (body?.action !== "reopen" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) return NextResponse.json({ error: "Некорректное действие" }, { status: 400 });
  if (!await canAccessRecord(gate.supabase, "properties", id)) return forbidden();
  const { data, error } = await serviceClient.rpc("crm_reopen_property", { p_id: id, p_owner_id: null });
  if (error || !data) return NextResponse.json({ error: error?.message || "Объект уже освободился или недоступен" }, { status: error ? 500 : 409 });
  after(() => logActivity({ client_table: "properties", client_id: id, client_name: data.title || "", action: "event", message: "Объект освободился" }));
  return NextResponse.json({ success: true });
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin();
  if (gate.denied) return gate.denied;
  const { user } = gate;
  const { id } = await params;
  const { data: property, error } = await serviceClient.from("properties").update({ status: "Неактивно" })
    .eq("id", id).or("status.is.null,status.not.in.(Неактивно,Сдано)").select("id,title").maybeSingle();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!property) return NextResponse.json({ error: "Объект сдан, уже в архиве или недоступен" }, { status: 409 });
  const goneTitle = property?.title || "";
  const goneUserId = user.id;
  after(async () => {
    await Promise.all([
      logActivity({
        client_table: "properties",
        client_id: id,
        client_name: goneTitle,
        action: "event",
        message: "Перенёс объект в архив: «" + goneTitle + "»",
      }),
      notifyAll({
        key: "objects_delete",
        message: "Объект перенесён в архив: «" + goneTitle + "»",
        related_to: "/dashboard/ours",
        actorUserId: goneUserId,
      }),
    ]);
  });
  return NextResponse.json({ success: true });
}
