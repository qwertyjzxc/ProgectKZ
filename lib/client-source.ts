export const CLIENT_SOURCE_OPTIONS = [
  "Krisha.kz",
  "Instagram",
  "TikTok",
  "Рекомендация",
  "Самообращение",
  "Сайт",
  "Другие источники",
];

export function normalizeClientSource(source?: string): string {
  const value = (source || "").normalize("NFKC").replace(/[\u200B-\u200D\uFEFF]/g, "").trim().replace(/\s+/g, " ");
  const legacy: Record<string, string> = {
    "крыша кз": "Krisha.kz",
    "инстаграмм": "Instagram",
    "инстаграм": "Instagram",
    "тик ток": "TikTok",
    "тикток": "TikTok",
  };
  const key = value.trim().toLowerCase();
  if (/^(krisha|крыша)([. ]?(kz|кз))?$/.test(key)) return "Krisha.kz";
  // Historical imports contain mixed Latin/Cyrillic characters and spelling variants.
  const spelling = key.replace(/[\s-]/g, "").replace(/o/g, "о").replace(/a/g, "а")
    .replace(/c/g, "с").replace(/e/g, "е").replace(/p/g, "р");
  if (/^с[ао]мо{1,2}бр[ао]щение$/.test(spelling)) return "Самообращение";
  return Object.hasOwn(legacy, key) ? legacy[key] : CLIENT_SOURCE_OPTIONS.find(option => option.toLowerCase() === key) ?? value;
}
