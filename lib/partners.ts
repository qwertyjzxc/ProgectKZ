export type PartnerFields = {
  name: string;
  partner_type: string;
  phone: string;
  source: string;
  city: string;
  terms: string;
  notes: string;
};

export type Partner = PartnerFields & { id: string; client_table: string | null; client_id: number | null; can_edit?: boolean };

// Use a single canonical string for identity and the database uniqueness constraint.
export function partnerPhone(phone?: string | null) {
  const raw = phone?.trim() || "";
  if (!/^\+?[\d\s().-]+$/.test(raw)) return "";
  let digits = raw.replace(/\D/g, "");
  if (!raw.startsWith("+")) {
    if (digits.length === 10) digits = "7" + digits;
    else if (digits.length === 11 && digits[0] === "8") digits = "7" + digits.slice(1);
    else if (digits.length < 11) return "";
  }
  if (digits.startsWith("7") && digits.length !== 11) return "";
  return /^[1-9]\d{7,14}$/.test(digits) ? "+" + digits : "";
}
