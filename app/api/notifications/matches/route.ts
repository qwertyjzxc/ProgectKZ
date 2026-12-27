import { NextRequest, NextResponse } from "next/server";
import { forbidden, requireUser } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";
import { clientListLink } from "@/lib/notify-links";
import { loadBrokerMatches } from "@/lib/matches";

type Scan = {
  revision: Record<string, number>;
  version: number;
  prices: Record<string, number> | null;
};

function prepareAlerts(matches: Awaited<ReturnType<typeof loadBrokerMatches>>, previous: Scan["prices"]) {
  const prices: Record<string, number> = {};
  const alerts = [];
  for (const source of ["clients_arenda", "clients_prodaja"] as const) {
    for (const [id, offers] of Object.entries(matches[source])) {
      let added = 0;
      let reduced = 0;
      let best = 0;
      for (const offer of offers) {
        const key = [source, id, offer.source, offer.id].join(":");
        prices[key] = offer.price;
        if (!previous) continue;
        const before = previous[key];
        if (!offer.status && before === undefined) {
          added++;
        } else if (offer.status === "rejected" && offer.price > 0 && before > offer.price) {
          reduced++;
        } else {
          continue;
        }
        best = Math.max(best, offer.score);
      }
      if (!added && !reduced) continue;
      const direction = source === "clients_arenda" ? "Аренда" : "Покупка";
      const summary = [
        added && `новых вариантов: ${added}`,
        reduced && `снижение цены у отклонённых вариантов: ${reduced}`,
      ].filter(Boolean).join(", ");
      alerts.push({
        related_id: Number(id),
        related_to: clientListLink(source === "clients_arenda" ? "arenda" : "prodaja", offers[0].clientType, Number(id)),
        message: `${direction} · Клиент №${id} · ${summary}. Лучшее совпадение: ${best}%`,
      });
    }
  }
  return { prices, alerts };
}

export async function POST(request: NextRequest) {
  const { denied, user, supabase } = await requireUser();
  if (denied) return denied;
  const body = await request.json().catch(() => null);
  const profileId = body?.profileId;
  const threshold = body?.threshold;
  if (!Number.isSafeInteger(profileId) || profileId <= 0 ||
      !Number.isInteger(threshold) || threshold < 0 || threshold > 100) {
    return NextResponse.json({ error: "Некорректный профиль или порог подбора" }, { status: 400 });
  }

  try {
    const owner = await serviceClient.from("profiles").select("id")
      .eq("id", profileId).eq("user_id", user.id).eq("is_active", true).maybeSingle();
    if (owner.error) throw owner.error;
    if (!owner.data) return forbidden();

    const scan = await serviceClient.rpc("crm_match_alert_scan", { p_profile: profileId, p_threshold: threshold });
    if (scan.error) {
      if (["PGRST202", "42883"].includes(scan.error.code)) {
        return NextResponse.json({ created: 0, available: false });
      }
      throw scan.error;
    }
    if (!scan.data) return NextResponse.json({ created: 0 });
    const { revision, version, prices: previous } = scan.data as Scan;
    // Подбор выполняется с правами текущего пользователя, включая ограничения каталога.
    const matches = await loadBrokerMatches(supabase, profileId, threshold);
    const { prices, alerts } = prepareAlerts(matches, previous);
    const saved = await serviceClient.rpc("crm_match_alert_commit", {
      p_profile: profileId, p_version: version, p_threshold: threshold,
      p_revision: revision, p_prices: prices, p_alerts: alerts,
    });
    if (saved.error) throw saved.error;
    return NextResponse.json({ created: saved.data });
  } catch (error) {
    console.error("[match alerts]", error instanceof Error ? error.message : error);
    return NextResponse.json({ error: "Не удалось обновить уведомления о подборе" }, { status: 500 });
  }
}
