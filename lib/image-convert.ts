interface OptimizedPhoto {
  buffer: Buffer;
  ext: string;
  contentType: string;
}

export async function optimizePropertyPhoto(input: Buffer): Promise<OptimizedPhoto> {
  const original = { buffer: input, ext: "", contentType: "" };
  try {
    const { default: sharp } = await import("sharp");
    const buffer = await sharp(input)
      .rotate()
      .resize({ width: 1920, height: 1920, fit: "inside", withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
    return { buffer, ext: "webp", contentType: "image/webp" };
  } catch {
    // Preserve uploads when Sharp is unavailable or cannot decode the input.
  }
  return original;
}
