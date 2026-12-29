import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  const body = await request.json();
  // Данные через сервис-клиент: см. комментарий в ../route.ts про рекурсивный RLS.
  const { data, error } = await serviceClient.from("profiles").update({
    full_name: body.full_name,
    role: body.role,
    pin: body.pin,
    phone: body.phone,
    email: body.email,
    avatar_color: body.avatar_color,
    is_active: body.is_active,
  }).eq("id", id).select().single();
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json(data);
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { denied } = await requireAdmin();
  if (denied) return denied;
  const { id } = await params;
  // Данные через сервис-клиент: см. комментарий в ../route.ts про рекурсивный RLS.
  const { error } = await serviceClient.from("profiles").delete().eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true });
}
