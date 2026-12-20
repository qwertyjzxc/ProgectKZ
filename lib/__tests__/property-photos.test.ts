import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { optimizePropertyPhoto } from "@/lib/image-convert";
import { propertyPhotoImageProps } from "@/lib/property-photos";

describe("property photos", () => {
  it("produces correctly sized AVIF versions within each byte budget", async () => {
    const input = await sharp({ create: { width: 1800, height: 1200, channels: 3, background: "#abcdef" } }).png().toBuffer();
    const photo = await optimizePropertyPhoto(input);
    expect(photo.ext).toBe("avif");
    expect(photo.contentType).toBe("image/avif");
    expect(photo.variants).toBeDefined();
    const variants = [
      { buffer: photo.buffer, width: 1600, bytes: 200_000 },
      { buffer: photo.variants!.card, width: 800, bytes: 60_000 },
      { buffer: photo.variants!.thumb, width: 256, bytes: 15_000 },
    ];
    for (const variant of variants) {
      const meta = await sharp(variant.buffer).metadata();
      expect(meta.compression).toBe("av1");
      expect(meta.width).toBe(variant.width);
      expect(variant.buffer.length).toBeLessThanOrEqual(variant.bytes);
    }
  });

  it("selects AVIF variants while keeping legacy and external photos compatible", () => {
    const base = "https://example.supabase.co/storage/v1/object/public/property-images/example";
    expect(propertyPhotoImageProps(`${base}-full.avif`, "card")).toEqual({ src: `${base}-card.avif`, unoptimized: true });
    expect(propertyPhotoImageProps(`${base}-full.avif`, "thumb")).toEqual({ src: `${base}-thumb.avif`, unoptimized: true });
    expect(propertyPhotoImageProps(`${base}.webp`, "thumb")).toEqual({ src: `${base}.webp` });
    expect(propertyPhotoImageProps("https://example.com/photo-full.avif", "thumb")).toEqual({ src: "https://example.com/photo-full.avif" });
  });
});
