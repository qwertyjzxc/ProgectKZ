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
  const value = source || "";
  const legacy: Record<string, string> = {
    "крыша кз": "Krisha.kz",
    "инстаграмм": "Instagram",
    "инстаграм": "Instagram",
    "тик ток": "TikTok",
    "тикток": "TikTok",
  };
  const key = value.trim().toLowerCase();
  return Object.hasOwn(legacy, key) ? legacy[key] : value;
}
