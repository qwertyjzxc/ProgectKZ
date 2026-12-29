// Keep the decimal separator separate from grouping spaces in pasted areas.
export function dealAreaBound(raw: string): string | null {
  const text = raw.trim().replace(",", ".");
  if (!text) return "";
  if (!/^(?:\d+|\d{1,3}(?:[ \u00a0\u202f]\d{3})+)(?:\.\d{0,6})?$/.test(text)) return null;
  const value = text.replace(/\s/g, "").replace(/\.$/, "");
  return value.split(".")[0].length <= 18 ? value : null;
}
