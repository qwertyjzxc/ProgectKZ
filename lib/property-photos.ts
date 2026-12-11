export function propertyPhotoUrls(cover: unknown, photos: unknown): string[] {
  return [...new Set([cover, ...(Array.isArray(photos) ? photos : [])]
    .filter((url): url is string => typeof url === "string" && url.trim() !== ""))];
}
