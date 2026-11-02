import { NextRequest, NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase/service";
import { requireUser } from "@/lib/route-auth";

// Выбор клиента для «Отправить клиенту»: имя, раздел, статус — БЕЗ телефона,
// поэтому маскировка телефонов (phone-visibility) здесь не нужна.
const TABLES = [
  { table: "clients_arenda", label: "Аренда" },
  { table: "clients_prodaja", label: "Покупка" },
] as const;
const INACTIVE = ["Сделка завершена", "Закрыт без сделки"];

export async function GET(request: NextRequest) {
  const { denied } = await requireUser();
  if (denied) return denied;
  const q = (request.nextUrl.searchParams.get("q") || "").trim().replace(/[%_,()*"\\]/g, "").slice(0, 60);

  const results = await Promise.all(TABLES.map(async t => {
    let query = serviceClient.from(t.table).select("id,name,type,completed,broker").order("created_at", { ascending: false }).limit(20);
    if (q) query = query.ilike("name", "%" + q + "%");
    const { data } = await query;
    return ((data || []) as Array<Record<string, unknown>>)
      .filter(r => !INACTIVE.includes(String(r.completed || "")))
      .map(r => ({
        id: r.id as number,
        table: t.table,
        section: t.label,
        name: String(r.name || "Без имени"),
        type: String(r.type || ""),
        status: String(r.completed || ""),
        broker: String(r.broker || ""),
      }));
  }));
  return NextResponse.json(results.flat().slice(0, 30));
}
