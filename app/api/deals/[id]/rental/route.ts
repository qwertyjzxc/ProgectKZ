import { after, NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";
import { logActivity } from "@/lib/activity";
import { DEAL_TABLE_MAP } from "@/lib/deal-types";
import { formatDateOnly } from "@/lib/format";
import { readRentalPeriod, rentalDate } from "@/lib/rental-period";

export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin();
  if (gate.denied) return gate.denied;
  const id = Number((await params).id);
  const body = await request.json().catch(() => null);
  const table = body && Object.hasOwn(DEAL_TABLE_MAP, body.dealType) ? DEAL_TABLE_MAP[body.dealType] : null;
  if (!Number.isSafeInteger(id) || id < 1 || !table) {
    return NextResponse.json({ error: "Укажите сделку" }, { status: 400 });
  }
  const previous = rentalDate(body.previousEnd);
  const end = rentalDate(body.rentalEnd);
  const period = previous ? null : readRentalPeriod(body.rentalStart, body.rentalEnd);
  if (!end || (body.previousEnd != null && !previous) || (previous ? end <= previous : !period)) {
    return NextResponse.json({ error: previous ? "Выберите дату позднее текущего окончания аренды" : "Укажите корректные даты аренды" }, { status: 400 });
  }
  const { data, error } = await serviceClient.rpc("crm_change_deal_rental", {
    p_table: table, p_id: id, p_start: period?.rental_start_date ?? null, p_end: end, p_expected_end: previous,
  });
  if (error) {
    if (error.code === "P0001") return NextResponse.json({ error: error.message }, { status: 409 });
    console.error("[deal rental] update", error.message);
    return NextResponse.json({ error: "Не удалось сохранить срок аренды" }, { status: 500 });
  }
  after(() => logActivity({ client_table: table, client_id: id, client_name: data.name || "", action: "update",
    message: previous ? "Продлил аренду по " + formatDateOnly(end) : "Указал срок аренды по " + formatDateOnly(end) }));
  return NextResponse.json({ rental_start_date: data.rental_start_date, rental_end_date: data.rental_end_date,
    rental_released_at: data.rental_released_at });
}
