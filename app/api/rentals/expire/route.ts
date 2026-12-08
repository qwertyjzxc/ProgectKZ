import { NextRequest, NextResponse } from "next/server";
import { requireCronOrAdmin } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";

export async function POST(request: NextRequest) {
  const gate = await requireCronOrAdmin(request);
  if (gate.denied) return gate.denied;
  const { data, error } = await serviceClient.rpc("crm_expire_deal_rentals");
  if (error) {
    console.error("[rental expiration]", error.message);
    return NextResponse.json({ error: "Не удалось обработать истёкшие сроки аренды" }, { status: 500 });
  }
  return NextResponse.json({ processed: data });
}
