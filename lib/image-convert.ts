import type { Sharp } from "sharp";

interface OptimizedPhoto {
  buffer: Buffer;
  ext: string;
  contentType: string;
  variants?: { thumb: Buffer; card: Buffer };
}

async function encodeAvif(source: Sharp, maxSide: number, targetBytes: number): Promise<Buffer> {
  let side = maxSide;
  let quality = 50;
  for (;;) {
    const buffer = await source.clone()
      .resize({ width: side, height: side, fit: "inside", withoutEnlargement: true })
      .avif({ quality, effort: 3 })
      .toBuffer();
    if (buffer.length <= targetBytes || side === 1) return buffer;

    if (quality === 50) {
      quality = 38;
      continue;
    }
    // Reduce dimensions only when quality adjustment alone cannot meet the budget.
    side = Math.max(1, Math.floor(side * Math.min(0.9, Math.sqrt(targetBytes / buffer.length) * 0.95)));
  }
}

export async function optimizePropertyPhoto(input: Buffer): Promise<OptimizedPhoto> {
  const original = { buffer: input, ext: "", contentType: "" };
  try {
    const { default: sharp } = await import("sharp");
    const { data, info } = await sharp(input)
      .rotate()
      .resize({ width: 1600, height: 1600, fit: "inside", withoutEnlargement: true })
      .raw().toBuffer({ resolveWithObject: true });
    const source = sharp(data, { raw: { width: info.width, height: info.height, channels: info.channels } });
    const maxSide = Math.max(info.width, info.height);
    const [buffer, card, thumb] = await Promise.all([
      encodeAvif(source, maxSide, 200_000),
      encodeAvif(source, Math.min(maxSide, 800), 60_000),
      encodeAvif(source, Math.min(maxSide, 256), 15_000),
    ]);
    return { buffer, ext: "avif", contentType: "image/avif", variants: { card, thumb } };
  } catch (error) {
    // Retain support for image formats that the installed encoder cannot decode.
    console.warn("[property-photos] conversion failed:", error);
    return original;
  }
}
