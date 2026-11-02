import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/route-auth";
import { fetchKrishaDetails } from "@/lib/krisha";

// Подробности объявления для карточки объекта (описание, фото, даты).
// Тянем с krisha.kz по запросу — в базе хранится только короткая карточка выдачи.
export async function GET(request: NextRequest) {
  const { denied } = await requireUser();
  if (denied) return denied;
  const id = Number(request.nextUrl.searchParams.get("id") || 0);
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ error: "Некорректный ID объявления" }, { status: 400 });
  try {
    return NextResponse.json(await fetchKrishaDetails(id));
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : "Не удалось загрузить объявление с Krisha.kz" },
      { status: 502 }
    );
  }
}
