"use client";

import Image from "next/image";

export default function PropertyPhotoSlides({ images, index, sizes, alt, fullscreen = false, cover = false }: {
  images: string[]; index: number; sizes: string; alt: string; fullscreen?: boolean; cover?: boolean;
}) {
  // Keep the selected photo and both neighbours mounted so changing slides reuses loaded images.
  const neighbors = new Set([index, (index + 1) % images.length, (index - 1 + images.length) % images.length]);
  return images.map((src, i) => {
    if (!neighbors.has(i)) return null;
    const active = i === index;
    // Uploaded WebP files are already resized; use them directly across all gallery sizes.
    const ready = /\/storage\/v1\/object\/public\/property-images\/[^/?]+\.webp(?:\?|$)/i.test(src);
    return <Image key={src + i} src={src} alt={active ? alt : ""} aria-hidden={!active}
      {...(fullscreen ? { width: 1920, height: 1920 } : { fill: true })}
      sizes={sizes} unoptimized={ready ? true : undefined} loading="eager" fetchPriority={active ? "high" : "low"}
      className={(fullscreen ? "max-h-full max-w-full h-auto w-auto object-contain" : cover ? "object-cover" : "object-contain") + (active ? "" : " invisible absolute pointer-events-none")} />;
  });
}
