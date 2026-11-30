import { NextRequest, NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase/service";
import { requireUser, forbidden } from "@/lib/route-auth";
import { canAccessRecord } from "@/lib/crm-access";
import type { SupabaseClient } from "@supabase/supabase-js";
import { CLIENT_OBJECT_STATUS_LABELS } from "@/lib/client-objects";

const TEXT_FIELDS = ["viewing_result", "client_comment", "broker_comment", "rejection_reason"] as const;

async function update(supabase: SupabaseClient, id: number, actor: string, patch: Record<string, unknown>) {
  const { data: link } = await serviceClient.from("client_objects")
    .select("client_table,client_id,property_id").eq("id", id).maybeSingle();
  if (!link) return NextResponse.json({ error: "Объект в подборке не найден" }, { status: 404 });
  if (!await canAccessRecord(supabase, link.client_table, link.client_id)
      || (link.property_id && !await canAccessRecord(supabase, "properties", link.property_id))) return forbidden();
  const { data, error } = await serviceClient.rpc("update_client_object_viewing", {
    p_id: id, p_actor: actor, p_patch: patch,
  });
  if (error) {
    if (error.code === "P0001") return NextResponse.json({ error: error.message }, { status: 400 });
    if (error.code === "22007" || error.code === "22008") {
      return NextResponse.json({ error: "Проверьте дату и время просмотра" }, { status: 400 });
    }
    console.error("[client-objects] update", error);
    const message = error.code === "PGRST202"
      ? "Выполните миграцию supabase-client-object-viewings.sql"
      : "Не удалось сохранить изменения в подборке";
    return NextResponse.json({ error: message }, { status: 500 });
  }
  if (data.not_found) return NextResponse.json({ error: "Объект в подборке не найден" }, { status: 404 });
  return NextResponse.json({ success: true });
}

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "Некорректный ID" }, { status: 400 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Некорректные данные" }, { status: 400 });
  }

  const patch: Record<string, unknown> = {};
  if ("status" in body) {
    if (typeof body.status !== "string" || !Object.hasOwn(CLIENT_OBJECT_STATUS_LABELS, body.status)) {
      return NextResponse.json({ error: "Некорректный статус объекта" }, { status: 400 });
    }
    patch.status = body.status;
  }
  if ("viewing_at" in body) {
    if (typeof body.viewing_at !== "string" ||
        (body.viewing_at && !/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/.test(body.viewing_at))) {
      return NextResponse.json({ error: "Проверьте дату и время просмотра" }, { status: 400 });
    }
    patch.viewing_at = body.viewing_at;
  }
  for (const key of TEXT_FIELDS) {
    if (!(key in body)) continue;
    if (typeof body[key] !== "string" || body[key].length > 2000) {
      return NextResponse.json({ error: "Длина комментария или результата должна быть не больше 2000 символов" }, { status: 400 });
    }
    patch[key] = body[key].trim();
  }
  if ("favorite" in body) {
    if (typeof body.favorite !== "boolean") return NextResponse.json({ error: "Некорректная отметка избранного" }, { status: 400 });
    patch.favorite = body.favorite;
  }
  if (body.create_task === true) {
    patch.create_task = true;
    if (Number.isSafeInteger(body.assignee_id) && body.assignee_id > 0) patch.assignee_id = body.assignee_id;
  }
  if (body.complete_viewing === true) patch.complete_viewing = true;
  return update(gate.supabase, id, gate.user.id, patch);
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const id = Number((await params).id);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "Некорректный ID" }, { status: 400 });
  return update(gate.supabase, id, gate.user.id, { remove: true });
}
