import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/route-auth";
import { acceptsMatches, INACTIVE_MATCH_STATUSES } from "@/lib/client-status";

// Выбор клиента для подборки: имя, раздел, статус — без телефона,
// поэтому маскировка телефонов (phone-visibility) здесь не нужна.
const TABLES = [
  { table: "clients_arenda", label: "Аренда" },
  { table: "clients_prodaja", label: "Покупка" },
] as const;

export async function GET(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const q = (request.nextUrl.searchParams.get("q") || "").trim().replace(/[%_,()*"\\]/g, "").slice(0, 60);

  const responses = await Promise.all(TABLES.map(async t => {
    const inactive = "(" + INACTIVE_MATCH_STATUSES.map(status => '"' + status + '"').join(",") + ")";
    let query = gate.supabase.from(t.table).select("id,name,type,completed,broker")
      .is("archived_at", null)
      .or("completed.is.null,completed.not.in." + inactive).order("created_at", { ascending: false }).limit(20);
    if (q) query = query.ilike("name", "%" + q + "%");
    return { ...await query, section: t };
  }));
  if (responses.some(r => r.error)) {
    return NextResponse.json({ error: "Не удалось загрузить клиентов" }, { status: 500 });
  }
  const results = responses.flatMap(({ data, section }) =>
      (data || []).filter(r => acceptsMatches(r.completed)).map(r => ({
        id: r.id as number,
        table: section.table,
        section: section.label,
        name: String(r.name || "Без имени"),
        type: String(r.type || ""),
        status: String(r.completed || ""),
        broker: String(r.broker || ""),
      })));
  return NextResponse.json(results.slice(0, 30));
}
