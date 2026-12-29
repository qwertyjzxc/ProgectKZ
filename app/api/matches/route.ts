import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/route-auth";
import { parseDealObjectRef } from "@/lib/deal-object-catalog";
import { loadMatches, type MatchKey } from "@/lib/matches";

// Keep only the order of IDs and counters. Each page still reads visible rows
// through the current user's Supabase session. Cold workers simply re-rank.
const rankings = new Map<string, {
  scope: string; expires: number; keys: MatchKey[]; total: number; ownCount: number;
}>();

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
    const scope = JSON.stringify([gate.user.id, source, ids[0], minScore, catalog]);
    let cursor = params.get("cursor") ?? "";
    for (const [key, entry] of rankings) if (entry.expires <= Date.now()) rankings.delete(key);
    const entry = !batch && offset > 0 ? rankings.get(cursor) : undefined;
    const cached = entry?.scope === scope ? entry : undefined;
    const { matches, counts, ownCount, filteredTotal, ranking } = await loadMatches(gate.supabase, source, ids, minScore, batch,
      batch ? undefined : { limit, offset: cached ? 0 : offset, catalog, candidates: cached?.keys.slice(offset, offset + limit) });
    const total = counts[ids[0].toLowerCase()] ?? 0;
    if (!cached) {
      cursor = "";
      if (ranking.length) {
        const oldest = rankings.keys().next().value;
        if (rankings.size >= 32 && oldest) rankings.delete(oldest);
        cursor = crypto.randomUUID();
        rankings.set(cursor, { scope, expires: Date.now() + 60_000, keys: ranking, total, ownCount });
      }
    }
    const payload = batch
      ? { counts: Object.fromEntries(ids.map(id => [id, counts[id.toLowerCase()] ?? 0])) }
      : { matches: matches[ids[0].toLowerCase()] ?? [], total: cached?.total ?? total, ownCount: cached?.ownCount ?? ownCount,
          filteredTotal: cached?.keys.length ?? filteredTotal, cursor };
    return NextResponse.json(payload, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[matches]", error);
    return NextResponse.json({ error: "Не удалось загрузить подбор" }, { status: 500 });
  }
}
