import { NextRequest, NextResponse } from "next/server";
import { requireUser, forbidden } from "@/lib/route-auth";
import { crmRole } from "@/lib/crm-access";
import { uploadPropertyPhotos } from "@/lib/property-photo-upload";

export async function POST(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  if (!await crmRole(gate.user.id)) return forbidden();

  const form = await request.formData().catch(() => null);
  const entries = form?.getAll("photo") ?? [];
  if (entries.length !== 1 || typeof entries[0] === "string") {
    return NextResponse.json({ error: "Ожидается одна фотография" }, { status: 400 });
  }
  const uploaded = await uploadPropertyPhotos(gate.supabase, gate.user.id, entries, true);
  if (uploaded.error) return NextResponse.json({ error: uploaded.error }, { status: uploaded.status });
  return NextResponse.json({ path: uploaded.paths[0], names: uploaded.names });
}
