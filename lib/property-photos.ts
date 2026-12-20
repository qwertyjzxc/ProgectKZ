export function propertyPhotoImageProps(url: string, variant: "full" | "card" | "thumb") {
  const hasVariants = /\/storage\/v1\/object\/public\/property-images\/[^/?]+-full\.avif(?:\?|$)/i.test(url);
  if (hasVariants) {
    return { src: url.replace(/-full\.avif(?=\?|$)/i, `-${variant}.avif`), unoptimized: true as const };
  }
  return { src: url };
}

export function propertyPhotoUrls(cover: unknown, photos: unknown): string[] {
  return [...new Set([cover, ...(Array.isArray(photos) ? photos : [])]
    .filter((url): url is string => typeof url === "string" && url.trim() !== ""))];
}
