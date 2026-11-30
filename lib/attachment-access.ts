function attachmentPaths(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(attachmentPaths);
  if (value && typeof value === "object") return Object.values(value).flatMap(attachmentPaths);
  if (typeof value !== "string") return [];
  const url = value.trim();
  if (url.startsWith("[") || url.startsWith("{") || url.startsWith('"')) {
    try { return attachmentPaths(JSON.parse(url)); } catch { return []; }
  }
  const match = url.match(/^https?:\/\/[^/\s]+\/storage\/v1\/object\/(?:public\/)?((?:attachments|deal-documents)\/.+)$/);
  return match ? [match[1]] : [];
}

export function assertAttachmentLinks(userId: string, incoming: unknown, previous?: unknown) {
  const saved = new Set(attachmentPaths(previous));
  for (const path of attachmentPaths(incoming)) {
    const name = path.slice(path.indexOf("/") + 1);
    if (!saved.has(path) && !name.startsWith(userId + "_")) {
      throw new Error("Для нового вложения загрузите файл в эту карточку");
    }
  }
}
