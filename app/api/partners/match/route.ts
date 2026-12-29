import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/route-auth";

// Batch the visible contacts and avoid putting phone numbers in access logs.
export async function POST(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const keys: unknown = await request.json().catch(() => null);
  if (!Array.isArray(keys) || !keys.length || keys.length > 100 ||
      !keys.every(key => typeof key === "string" && /^(?:\+[1-9]\d{7,14}|clients_(?:arenda|prodaja):[1-9]\d{0,15})$/.test(key))) {
    return NextResponse.json({ error: "Некорректные данные для поиска" }, { status: 400 });
  }
  const filters: string[] = [];
  const phones = keys.filter(key => key.startsWith("+"));
  if (phones.length) filters.push("phone.in.(" + phones.join(",") + ")");
  for (const table of ["clients_arenda", "clients_prodaja"]) {
    const ids = keys.filter(key => key.startsWith(table + ":")).map(key => key.split(":")[1]);
    if (ids.length) filters.push("and(client_table.eq." + table + ",client_id.in.(" + ids.join(",") + "))");
  }
  const { data, error } = await gate.supabase.from("crm_partners")
    .select("phone,client_table,client_id").or(filters.join(",")).abortSignal(request.signal);
  if (error) return NextResponse.json({ error: "Не удалось определить партнёров" }, { status: 503 });
  const found = new Set(data.flatMap(row => [row.phone, row.client_table + ":" + row.client_id]));
  return NextResponse.json(keys.filter(key => found.has(key)));
}
