import { serviceClient } from "@/lib/supabase/service";
import { LEGACY_OWNER_CATEGORIES, OWNER_OBJECT_FIELDS, OWNER_OBJECT_TYPES, OWNER_PARTY_TYPES, OWNER_STATUS_LABELS, readOwnerObjectDetails, type CrmOwner, type OwnerObjectDetails, type OwnerObjectField } from "@/lib/crm-owners";
import { buildChanges } from "@/lib/activity";

export function ownerActivityChanges(before: CrmOwner | null, after: CrmOwner) {
  const details = buildChanges(readOwnerObjectDetails(before), readOwnerObjectDetails(after), OWNER_OBJECT_FIELDS);
  return [...buildChanges(before ? { ...before } : {}, { ...after }),
    ...details.map(change => ({ ...change, field: "object_details." + change.field }))];
}

export async function resolveOwner(id: number, category: string, client = serviceClient) {
  if (!Number.isSafeInteger(id) || id <= 0) return { data: null, error: null };
  let query = client.from("owners").select("*");
  if (category) {
    if (!LEGACY_OWNER_CATEGORIES.some(value => value === category)) return { data: null, error: null };
    query = query.eq("legacy_table", "owners_" + category).eq("legacy_id", id);
  } else {
    query = query.eq("id", id);
  }
  const { data, error } = await query.maybeSingle();
  return { data: data as CrmOwner | null, error };
}

export async function ownerFields(body: unknown, creating: boolean) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Error("Некорректная карточка");
  const input = body as Record<string, unknown>;
  const row: Record<string, unknown> = {};
  for (const key of ["name", "phone", "party_type", "source", "notes", "status"] as const) {
    if (input[key] === undefined) continue;
    if (typeof input[key] !== "string") throw new Error("Некорректное поле " + key);
    row[key] = input[key].trim();
  }
  if ((creating || "name" in row) && !row.name) throw new Error("Введите имя или название компании");
  if (row.party_type && !OWNER_PARTY_TYPES.some(value => value === row.party_type)) throw new Error("Выберите тип собственника");
  if ("status" in row && !Object.hasOwn(OWNER_STATUS_LABELS, String(row.status))) throw new Error("Выберите статус собственника");
  if ("object_details" in input) {
    const details = input.object_details;
    if (!details || typeof details !== "object" || Array.isArray(details)) throw new Error("Проверьте данные объекта");
    const objectDetails: OwnerObjectDetails = {};
    for (const [key, value] of Object.entries(details)) {
      if (!Object.hasOwn(OWNER_OBJECT_FIELDS, key)) continue;
      if (typeof value !== "string" || value.length > 500) throw new Error("Проверьте данные объекта");
      objectDetails[key as OwnerObjectField] = value.trim();
    }
    if (objectDetails.type && !OWNER_OBJECT_TYPES.some(type => type === objectDetails.type)) {
      throw new Error("Выберите тип недвижимости");
    }
    row.object_details = objectDetails;
  }
  if ("documents" in input) {
    if (!Array.isArray(input.documents) || input.documents.some(
      file => !file || typeof file.name !== "string" || typeof file.url !== "string",
    )) throw new Error("Некорректные документы");
    row.documents = JSON.stringify(input.documents);
  }
  if ("broker_id" in input) {
    if (input.broker_id === null) {
      row.broker_id = null;
      // A legacy broker label is preserved when there was no reliable ID match.
      if (input.clear_broker === true) row.broker = "";
    } else {
      if (!Number.isSafeInteger(input.broker_id)) throw new Error("Выберите сотрудника");
      const { data, error } = await serviceClient.from("profiles").select("id,first_name,last_name,full_name")
        .eq("id", input.broker_id).eq("is_active", true).maybeSingle();
      if (error) throw error;
      if (!data) throw new Error("Сотрудник не найден");
      row.broker_id = data.id;
      row.broker = [data.first_name, data.last_name].filter(Boolean).join(" ").trim() || data.full_name;
    }
  }
  return row;
}
