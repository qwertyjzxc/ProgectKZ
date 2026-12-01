import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/route-auth";
import { createClient } from "@/lib/supabase/server";

async function listingDetails(request: NextRequest) {
  const { denied } = await requireUser();
  if (denied) return denied;
  const id = Number(request.nextUrl.searchParams.get("id") || 0);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "Некорректный ID объявления" }, { status: 400 });
  const supabase = await createClient();
  const { data, error } = await supabase.from("objects").select("*").eq("krisha_id", id).maybeSingle();
  if (error) return NextResponse.json({ error: "Не удалось загрузить сохранённое объявление" }, { status: 502 });
  if (!data) return NextResponse.json({ error: "Сохранённое объявление не найдено" }, { status: 404 });
  return NextResponse.json({
    description: data.description || "",
    photos: data.image_url ? [data.image_url] : [],
    published: data.published_at || "",
    updated: data.listing_updated || "",
    attrs: {},
    source: "db",
  });
}

export const GET = listingDetails;
export const POST = listingDetails;
