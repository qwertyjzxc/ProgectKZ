import { NextRequest, NextResponse } from "next/server";
import { requireCronOrAdmin } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";

export const maxDuration = 60;

// Плановая чистка уведомлений по CRON_SECRET или вручную администратором.
const NOTIFICATIONS_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export async function POST(request: NextRequest) {
  const { denied } = await requireCronOrAdmin(request);
  if (denied) return denied;
  const notifCutoff = new Date(Date.now() - NOTIFICATIONS_TTL_MS).toISOString();
  const notifRes = await serviceClient.from("notifications").delete().lt("created_at", notifCutoff).select("id");
  if (notifRes.error) return NextResponse.json({ error: notifRes.error.message }, { status: 500 });
  return NextResponse.json({
    ok: true,
    deletedTasks: 0,
    deletedNotifications: notifRes.data?.length ?? 0,
  });
}
