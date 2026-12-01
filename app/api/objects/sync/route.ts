import { NextRequest, NextResponse } from "next/server";
import { requireCronOrAdmin } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";

export async function GET(request: NextRequest) {
  const { denied } = await requireCronOrAdmin(request);
  if (denied) return denied;
  const { data, error } = await serviceClient.from("objects").select("last_seen_at")
    .order("last_seen_at", { ascending: false, nullsFirst: false }).limit(1);
  if (error) return NextResponse.json({ error: "Не удалось получить состояние импорта" }, { status: 500 });
  return NextResponse.json({
    enabled: false,
    lastSeenAt: data?.[0]?.last_seen_at || null,
    method: "POST",
  });
}

export async function POST(request: NextRequest) {
  const { denied } = await requireCronOrAdmin(request);
  if (denied) return denied;
  return NextResponse.json({ error: "Добавляйте объявления по ссылкам в CRM" }, { status: 410 });
}
