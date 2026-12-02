import { after, NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";
import { GRANT_TABLES } from "@/lib/crm-access";
import { parseTaskContext } from "@/lib/task-context";
import { logActivity } from "@/lib/activity";
import { describeGrantedRecords, isGrantTable, listRecordOptions } from "@/lib/crm-record-options";

export async function GET(request: NextRequest) {
  const gate = await requireAdmin();
  if (gate.denied) return gate.denied;
  const params = request.nextUrl.searchParams;
  const table = params.get("catalogue");
  if (table !== null) {
    if (!isGrantTable(table)) return NextResponse.json({ error: "Выберите тип карточки" }, { status: 400 });
    try {
      return NextResponse.json(await listRecordOptions(serviceClient, table, params));
    } catch (error) {
      console.error("[access grants] catalogue:", error);
      return NextResponse.json({ error: "Не удалось загрузить карточки" }, { status: 500 });
    }
  }
  const profileId = Number(params.get("profile"));
  if (!Number.isSafeInteger(profileId) || profileId < 1) {
    return NextResponse.json({ error: "Выберите брокера" }, { status: 400 });
  }
  const { data, error } = await serviceClient.from("crm_record_grants").select("entity_table,entity_id,created_at")
    .eq("profile_id", profileId).order("created_at", { ascending: false });
  if (error) return NextResponse.json({ error: "Не удалось загрузить разрешения" }, { status: 500 });
  try {
    return NextResponse.json(await describeGrantedRecords(serviceClient, data));
  } catch (error) {
    console.error("[access grants] descriptions:", error);
    return NextResponse.json(data);
  }
}

async function mutate(request: NextRequest, remove: boolean) {
  const gate = await requireAdmin();
  if (gate.denied) return gate.denied;
  const body = await request.json().catch(() => null);
  const profileId = Number(body?.profile_id);
  const taskId = Number(body?.entity_id);
  const ref = body?.entity_table === "tasks" && Number.isSafeInteger(taskId) && taskId > 0
    ? { table: "tasks" as const, id: String(taskId) } : parseTaskContext(body?.entity_table, body?.entity_id);
  if (!Number.isSafeInteger(profileId) || profileId < 1 || !ref || !GRANT_TABLES.some(table => table === ref.table)) {
    return NextResponse.json({ error: "Выберите брокера и карточку" }, { status: 400 });
  }
  const key = { profile_id: profileId, entity_table: ref.table, entity_id: ref.id };
  if (!remove) {
    const [profile, record] = await Promise.all([
      serviceClient.from("profiles").select("id").eq("id", profileId).eq("is_active", true)
        .not("role", "in", "(admin,manager)").not("user_id", "is", null).maybeSingle(),
      serviceClient.from(ref.table).select("id").eq("id", ref.id).maybeSingle(),
    ]);
    if (!profile.data || !record.data) return NextResponse.json({ error: "Брокер или карточка недоступны" }, { status: 404 });
  }
  const result = remove
    ? await serviceClient.from("crm_record_grants").delete().match(key).select("profile_id")
    : await serviceClient.from("crm_record_grants").upsert({ ...key, granted_by: gate.user.id }, {
      onConflict: "profile_id,entity_table,entity_id", ignoreDuplicates: true,
    }).select("profile_id");
  if (result.error) return NextResponse.json({ error: "Не удалось сохранить разрешение" }, { status: 500 });
  if (result.data?.length) after(() => logActivity({
    client_table: ref.table, client_id: ref.id, client_name: "", action: "event",
    message: (remove ? "Отозвал доступ у брокера" : "Разрешил доступ брокеру") + " №" + profileId,
  }));
  return NextResponse.json({ success: true });
}

export async function POST(request: NextRequest) { return mutate(request, false); }
export async function DELETE(request: NextRequest) { return mutate(request, true); }
