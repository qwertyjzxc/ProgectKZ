import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/route-auth";
import { parseDealObjectRef } from "@/lib/deal-object-catalog";
import { loadMatches } from "@/lib/matches";

export async function GET(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const params = request.nextUrl.searchParams;
  const source = params.get("source");
  if (source !== "ours" && source !== "krisha" && source !== "clients_arenda" && source !== "clients_prodaja") {
    return NextResponse.json({ error: "Неизвестный раздел" }, { status: 400 });
  }
  const batch = params.has("ids");
  const ids = (params.get(batch ? "ids" : "id") || "").split(",");
  const validIds = ids.every(id => source === "ours" || source === "krisha"
    ? !!parseDealObjectRef(source, id)
    : /^[1-9]\d{0,15}$/.test(id) && Number.isSafeInteger(Number(id)));
  if (!validIds || ids.length > 50 || (!batch && ids.length !== 1) || (batch && params.has("id"))) {
    return NextResponse.json({ error: "Некорректный список записей" }, { status: 400 });
  }
  const minScore = Number(params.get("minScore") ?? 60);
  if (!Number.isInteger(minScore) || minScore < 0 || minScore > 100) {
    return NextResponse.json({ error: "Выберите порог совпадения от 0 до 100" }, { status: 400 });
  }
  const limit = Number(params.get("limit") ?? 30);
  const offset = Number(params.get("offset") ?? 0);
  const catalog = params.get("catalog") ?? "all";
  if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isSafeInteger(offset) || offset < 0 ||
      !["all", "ours", "krisha"].includes(catalog) || (catalog !== "all" && !source.startsWith("clients_"))) {
    return NextResponse.json({ error: "Некорректная страница подбора" }, { status: 400 });
  }
  try {
    const { matches, counts, ownCount, filteredTotal } = await loadMatches(gate.supabase, source, ids, minScore, batch,
      batch ? undefined : { limit, offset, catalog });
    const payload = batch
      ? { counts: Object.fromEntries(ids.map(id => [id, counts[id.toLowerCase()] ?? 0])) }
      : { matches: matches[ids[0].toLowerCase()] ?? [], total: counts[ids[0].toLowerCase()] ?? 0, ownCount, filteredTotal };
    return NextResponse.json(payload, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[matches]", error);
    return NextResponse.json({ error: "Не удалось загрузить подбор" }, { status: 500 });
  }
}
