import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";
import { catalogDirection } from "@/lib/deal-object-catalog";
import { formatContractNumber } from "@/lib/contract-number";

export async function GET(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const direction = catalogDirection(request.nextUrl.searchParams.get("category"));
  if (!direction) return NextResponse.json({ error: "Неизвестное направление" }, { status: 400 });
  // Only expose the two numbers. Viewing a hint must never reserve a number.
  const { data, error } = await serviceClient.from("crm_contract_numbers")
    .select("serial_no").eq("direction", direction).order("serial_no", { ascending: false })
    .limit(1).abortSignal(request.signal).maybeSingle();
  if (error) return NextResponse.json({ error: "Нумерация временно недоступна" }, { status: 503 });
  const last = Number(data?.serial_no ?? 0);
  return NextResponse.json({
    last: last ? formatContractNumber(last) : null,
    next: formatContractNumber(last + 1),
  }, { headers: { "Cache-Control": "private, no-store" } });
}
