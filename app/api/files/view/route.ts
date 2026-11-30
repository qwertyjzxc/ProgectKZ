import { NextRequest, NextResponse } from "next/server";
import { serviceClient } from "@/lib/supabase/service";
import { requireUser } from "@/lib/route-auth";

// Резолвер ссылок на приватные вложения: /api/files/view?url=<storage-url>.
// Проверяет доступ к карточке перед выдачей подписанной ссылки Storage.
const PRIVATE_BUCKETS = ["deal-documents", "attachments"];
const SIGNED_URL_TTL_S = 300;

export async function GET(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;

  const raw = request.nextUrl.searchParams.get("url") || "";
  if (!raw) return NextResponse.json({ error: "Нет ссылки на файл" }, { status: 400 });

  // .../storage/v1/object/[public/]<bucket>/<name> — иначе это не Storage-URL
  let bucket = "";
  let name = "";
  let encodedName = "";
  try {
    const url = new URL(raw);
    if (url.origin !== new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "").origin) {
      return NextResponse.json({ error: "Ссылка ведёт во внешнее хранилище" }, { status: 400 });
    }
    const m = url.pathname.match(/\/storage\/v1\/object\/(?:public\/)?([^/]+)\/(.+)$/);
    if (!m) return NextResponse.json({ error: "Ссылка не похожа на файл Storage" }, { status: 400 });
    bucket = decodeURIComponent(m[1]);
    encodedName = m[2];
    name = decodeURIComponent(encodedName);
  } catch {
    return NextResponse.json({ error: "Некорректная ссылка" }, { status: 400 });
  }
  if (!PRIVATE_BUCKETS.includes(bucket)) {
    return NextResponse.json({ error: "Бакет не обслуживается" }, { status: 400 });
  }
  const permission = await gate.supabase.rpc("crm_can_read_file", { p_bucket: bucket, p_name: encodedName });
  if (permission.error || permission.data !== true) {
    return NextResponse.json({ error: "Нет доступа" }, { status: 403 });
  }

  const { data, error } = await serviceClient.storage.from(bucket).createSignedUrl(name, SIGNED_URL_TTL_S);
  if (error || !data?.signedUrl) {
    return NextResponse.json({ error: error?.message || "Файл не найден" }, { status: 404 });
  }
  return NextResponse.redirect(data.signedUrl, { headers: { "Cache-Control": "private, no-store" } });
}
