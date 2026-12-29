import { NextRequest, NextResponse } from "next/server";
import { requireUser } from "@/lib/route-auth";
import { partnerPhone } from "@/lib/partners";

const fields = "id,name,partner_type,phone,source,city,terms,notes,client_table,client_id";
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });
const displayError = (code: string) => {
  if (code === "23505") return fail("Этот телефон или клиент уже есть в партнёрах", 409);
  if (code === "PT409") return fail("Требуется активная карточка помещения со статусом «Сделка завершена»", 409);
  if (code === "42501" || code === "PGRST116") return fail("Недостаточно прав для изменения партнёра", 403);
  if (code === "PGRST205" || code === "42P01") return fail("Для раздела партнёров требуется миграция supabase-crm-partners.sql", 503);
  return fail("Не удалось выполнить операцию с партнёрами", 500);
};

export async function GET(request: NextRequest) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const params = request.nextUrl.searchParams;
  const offset = Number(params.get("offset") || 0);
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 10000000) return fail("Некорректная страница");
  const q = (params.get("q") || "").slice(0, 100).replace(/[^\p{L}\p{N} -]/gu, " ").trim();
  let query = gate.supabase.from("crm_partners").select(`${fields},created_by` as const);
  if (q) {
    const digits = q.replace(/\D/g, "");
    const conditions = ["name", "city", "partner_type", "source"].map(col => col + ".ilike.%" + q + "%");
    if (digits && /^[\d\s-]+$/.test(q)) conditions.push("phone.ilike.%" + (partnerPhone(q).slice(1) || digits) + "%");
    query = query.or(conditions.join(","));
  }
  const [{ data, error }, manager] = await Promise.all([
    query.order("created_at", { ascending: false }).order("id", { ascending: false })
      .range(offset, offset + 50).abortSignal(request.signal),
    gate.supabase.rpc("crm_can_manage").abortSignal(request.signal),
  ]);
  if (error) return displayError(error.code);
  const rows = data.slice(0, 50).map(({ created_by, ...row }) => ({
    ...row, can_edit: manager.data === true || created_by === gate.user.id,
  }));
  return NextResponse.json({ rows, more: data.length > 50 }, { headers: { "Cache-Control": "private, no-store" } });
}

async function write(request: NextRequest, edit: boolean) {
  const gate = await requireUser();
  if (gate.denied) return gate.denied;
  const input = await request.json().catch(() => null);
  if (!input || typeof input !== "object") return fail("Нет данных партнёра");
  const value = (key: string): string => typeof input[key] === "string" ? input[key].trim() : "";
  const row = {
    name: value("name"), partner_type: value("partner_type"), phone: partnerPhone(value("phone")),
    source: value("source"), city: value("city"), terms: value("terms"), notes: value("notes"),
  };
  if (!row.phone || !row.partner_type || !row.name) return fail("Укажите имя, тип партнёра и корректный номер телефона");
  if (row.name.length > 250 || row.partner_type.length > 150 || row.source.length > 250 || row.city.length > 150 ||
      row.terms.length > 5000 || row.notes.length > 5000) return fail("Превышена допустимая длина поля");
  const link = input.client_table != null || input.client_id != null;
  if (link && (!["clients_arenda", "clients_prodaja"].includes(input.client_table) ||
      !Number.isSafeInteger(input.client_id) || input.client_id < 1)) return fail("Некорректная карточка клиента");
  if (edit && !/^[a-f0-9-]{36}$/i.test(value("id"))) return fail("Некорректная карточка партнёра");
  // RLS restricts editing to the author and managers. The BEFORE INSERT trigger
  // also checks access, type and completion status under a lock on the client.
  const mutation = edit
    ? gate.supabase.from("crm_partners").update(row).eq("id", value("id"))
    : link
      ? gate.supabase.from("crm_partners").insert({ ...row, client_table: input.client_table, client_id: input.client_id })
      : gate.supabase.from("crm_partners").insert(row);
  const { data, error } = await mutation.select(fields).single();
  if (error) return displayError(error.code);
  return NextResponse.json(data, { status: edit ? 200 : 201 });
}

export const POST = (request: NextRequest) => write(request, false);
export const PUT = (request: NextRequest) => write(request, true);
