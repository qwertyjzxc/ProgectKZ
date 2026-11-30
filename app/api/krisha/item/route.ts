import { after, NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/route-auth";
import { fetchKrishaDetails } from "@/lib/krisha";
import { serviceClient } from "@/lib/supabase/service";

// Подробности объявления для карточки объекта (описание, фото, даты).
// Тянем с krisha.kz по запросу — в базе хранится только короткая карточка выдачи.
async function listingDetails(request: NextRequest, savePublication: boolean) {
  const { denied } = await requireUser();
  if (denied) return denied;
  const id = Number(request.nextUrl.searchParams.get("id") || 0);
  if (!Number.isSafeInteger(id) || id <= 0) return NextResponse.json({ error: "Некорректный ID объявления" }, { status: 400 });
  try {
    const details = await fetchKrishaDetails(id);
    const published = details.published.trim().slice(0, 100);
    if (savePublication && published) {
      after(async () => {
        const { error } = await serviceClient.from("objects").update({ published_at: published })
          .eq("krisha_id", id).is("published_at", null);
        if (error) console.warn("[krisha] Не удалось сохранить дату публикации:", error.message);
      });
    }
    return NextResponse.json(details);
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Не удалось загрузить объявление с Krisha.kz" },
      { status: 502 }
    );
  }
}

export function GET(request: NextRequest) {
  return listingDetails(request, false);
}

export function POST(request: NextRequest) {
  return listingDetails(request, true);
}
