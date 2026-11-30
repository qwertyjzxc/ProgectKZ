import { NextRequest, NextResponse } from "next/server";
import { requireCronOrAdmin } from "@/lib/route-auth";
import { serviceClient } from "@/lib/supabase/service";
import { upsertWithColumnFallback } from "@/lib/supabase-column-fallback";
import {
  fetchAllKrishaListings,
  KRISHA_CATEGORIES,
  MAX_KRISHA_PAGES,
  type KrishaListing,
} from "@/lib/krisha";

export const maxDuration = 300;

// Бюджет на весь обход: maxDuration=300, запас ~60с на разогрев и upsert-ы.
// Категории, не успевшие закончиться, останавливаются до следующей страницы —
// функция отвечает корректно, вместо того чтобы быть убитой посреди запроса.
const SYNC_BUDGET_MS = 240_000;
// Не все 7 категорий одновременно: по 3 потока — 7 параллельных запросов
// к krisha.kz на каждую страницу это слишком агрессивно (captcha).
const SYNC_CONCURRENCY = 3;

async function syncCategory(dealType: string, propType: string, maxPages: number, stopByMs: number) {
  const runStarted = new Date().toISOString();

  const batch = await fetchAllKrishaListings(
    { dealType, propType },
    maxPages,
    async ({ items }) => {
      if (items.length === 0) return;
      // removed_at: null — объявление вернулось на Krisha, «снят» больше не показываем
      const rows: Array<KrishaListing & { is_active: boolean; last_seen_at: string; removed_at: null }> = items.map(it => ({
        ...it,
        is_active: true,
        last_seen_at: runStarted,
        removed_at: null,
      }));
      const { error } = await upsertWithColumnFallback(serviceClient, "objects", rows as unknown as Array<Record<string, unknown>>, "krisha_id");
      if (error) throw new Error((error as { message?: string }).message || "Ошибка записи объявлений");
    },
    stopByMs
  );

  // Снимаем с публикации объявления категории, которых больше нет на krisha.kz.
  // Объект не удаляется, а получает статус «снят» и дату снятия (removed_at) —
  // потом в карточке видно «Объект снят 24.10.2026» (ТЗ п.15.4–5).
  // Деактивация выполняется ТОЛЬКО если категория была обойдена полностью
  // (иначе неполный обход «снимет» объявления со страниц, которые не успели скачать).
  let deactivated = 0;
  const completed = batch.totalPages > 0 && batch.pagesFetched >= batch.totalPages;
  if (completed && batch.items.length > 0) {
    const removeQuery = (withDate: boolean) => serviceClient
      .from("objects")
      .update(withDate ? { is_active: false, removed_at: new Date().toISOString() } : { is_active: false })
      .eq("deal_type", dealType)
      .eq("prop_type", propType)
      .eq("is_active", true) // дату снятия не перезаписываем у уже снятых
      .lt("last_seen_at", runStarted)
      .select("id");
    let res = await removeQuery(true);
    // миграция supabase-krisha-clients.sql ещё не применена — снимаем без даты
    if (res.error && /removed_at/.test(res.error.message)) {
      console.warn('[schema-drift] таблица "objects": колонка "removed_at" отсутствует в БД. Примените supabase-krisha-clients.sql.');
      res = await removeQuery(false);
    }
    if (res.error) throw new Error(res.error.message);
    deactivated = res.data?.length ?? 0;
  }

  return {
    dealType,
    propType,
    imported: batch.items.length,
    pagesFetched: batch.pagesFetched,
    totalPages: batch.totalPages,
    completed,
    deactivated,
  };
}

async function handle(request: NextRequest) {
  let body: Record<string, unknown> = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const maxPages = Math.max(
    1,
    Math.min(MAX_KRISHA_PAGES, parseInt(String(body.maxPages || request.nextUrl.searchParams.get("maxPages") || MAX_KRISHA_PAGES), 10) || MAX_KRISHA_PAGES)
  );

  const categories =
    body.dealType || body.propType || request.nextUrl.searchParams.get("dealType") || request.nextUrl.searchParams.get("propType")
      ? [{
          dealType: String(body.dealType || request.nextUrl.searchParams.get("dealType") || "Продажа"),
          propType: String(body.propType || request.nextUrl.searchParams.get("propType") || "Квартира"),
        }]
      : KRISHA_CATEGORIES;

  // Раньше категории шли строго последовательно и гарантированно не влезали
  // в maxDuration: 7 × (до 504 страниц × ~0.9с) ≈ десятки минут, функцию убивало
  // на 300-й секунде и последние категории не синхронизировались никогда.
  // Теперь: пул по 3 + общий бюджет времени + ошибка одной категории (капча,
  // сеть) не роняет остальные — она попадает в results как error.
  const deadline = Date.now() + SYNC_BUDGET_MS;
  const results: Array<Record<string, unknown>> = [];
  const queue = [...categories];
  await Promise.all(
    Array.from({ length: Math.min(SYNC_CONCURRENCY, queue.length) }, async () => {
      for (;;) {
        const cat = queue.shift();
        if (!cat) return;
        try {
          results.push(await syncCategory(cat.dealType, cat.propType, maxPages, deadline));
        } catch (e) {
          results.push({
            dealType: cat.dealType,
            propType: cat.propType,
            error: e instanceof Error ? e.message : "Ошибка синхронизации категории",
          });
        }
      }
    })
  );

  const imported = results.reduce((s, r) => s + (Number(r.imported) || 0), 0);
  const deactivated = results.reduce((s, r) => s + (Number(r.deactivated) || 0), 0);
  return NextResponse.json({ ok: true, imported, deactivated, results });
}

export async function GET(request: NextRequest) {
  const { denied } = await requireCronOrAdmin(request);
  if (denied) return denied;
  const { data, error } = await serviceClient.from("objects").select("last_seen_at")
    .order("last_seen_at", { ascending: false, nullsFirst: false }).limit(1);
  if (error) return NextResponse.json({ error: "Не удалось получить состояние импорта" }, { status: 500 });
  return NextResponse.json({
    enabled: process.env.KRISHA_IMPORT_ENABLED === "true",
    lastSeenAt: data?.[0]?.last_seen_at || null,
    method: "POST",
  });
}

export async function POST(request: NextRequest) {
  const { denied } = await requireCronOrAdmin(request);
  if (denied) return denied;
  if (process.env.KRISHA_IMPORT_ENABLED !== "true") {
    return NextResponse.json({ error: "Импорт Krisha выключен в настройках сервера" }, { status: 503 });
  }
  return handle(request);
}
