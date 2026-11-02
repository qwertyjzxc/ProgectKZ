import { NextRequest, NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase/service";
import { requireUser } from "@/lib/route-auth";
import { logActivity } from "@/lib/activity";

type Row = Record<string, unknown>;

const STATUS_EVENT: Record<string, string> = {
  picked: "возвращён в подборку",
  sent: "отправлен клиенту",
  viewed: "просмотрен клиентом",
};

async function load(id: number): Promise<Row | null> {
  const { data } = await serviceClient.from("client_objects").select("*").eq("id", id).limit(1);
  return (data?.[0] as Row) ?? null;
}

async function clientName(table: string, id: number): Promise<string> {
  const { data } = await serviceClient.from(table).select("name").eq("id", id).limit(1);
  return String(data?.[0]?.name || "");
}

function objectLabel(row: Row): string {
  return row.source === "krisha" ? "Krisha №" + row.krisha_id : "из базы";
}

// Смена статуса объекта в подборке: подобран → отправлен → просмотрен.
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { denied } = await requireUser();
  if (denied) return denied;
  const id = Number((await params).id);
  if (!(id > 0)) return NextResponse.json({ error: "Некорректный ID" }, { status: 400 });
  try {
    const body = await request.json();
    const status = String(body.status || "");
    if (!["picked", "sent", "viewed"].includes(status)) return NextResponse.json({ error: "Некорректный статус" }, { status: 400 });
    const row = await load(id);
    if (!row) return NextResponse.json({ error: "Не найдено" }, { status: 404 });
    if (row.status === status) return NextResponse.json({ success: true });

    const now = new Date().toISOString();
    const patch: Row = { status };
    // viewed подразумевает, что объект уже отправлен; picked сбрасывает обе отметки
    if (status === "sent") { patch.sent_at = row.sent_at || now; patch.viewed_at = null; }
    if (status === "viewed") { patch.sent_at = row.sent_at || now; patch.viewed_at = now; }
    if (status === "picked") { patch.sent_at = null; patch.viewed_at = null; }
    const { error } = await serviceClient.from("client_objects").update(patch).eq("id", id);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });

    const table = String(row.client_table);
    const cId = Number(row.client_id);
    await logActivity({
      client_table: table,
      client_id: cId,
      client_name: await clientName(table, cId),
      action: "event",
      message: "Объект " + objectLabel(row) + " " + STATUS_EVENT[status],
    });
    return NextResponse.json({ success: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Unknown error" }, { status: 400 });
  }
}

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { denied } = await requireUser();
  if (denied) return denied;
  const id = Number((await params).id);
  if (!(id > 0)) return NextResponse.json({ error: "Некорректный ID" }, { status: 400 });
  const row = await load(id);
  if (!row) return NextResponse.json({ error: "Не найдено" }, { status: 404 });
  const { error } = await serviceClient.from("client_objects").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const table = String(row.client_table);
  const cId = Number(row.client_id);
  await logActivity({
    client_table: table,
    client_id: cId,
    client_name: await clientName(table, cId),
    action: "event",
    message: "Объект " + objectLabel(row) + " убран из подборки",
  });
  return NextResponse.json({ success: true });
}
