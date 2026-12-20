"use client";

import Image from "next/image";
import { propertyPhotoImageProps } from "@/lib/property-photos";

export default function PropertyPhotoSlides({ images, index, sizes, alt, fullscreen = false, cover = false }: {
  images: string[]; index: number; sizes: string; alt: string; fullscreen?: boolean; cover?: boolean;
}) {
  // Keep the selected photo and both neighbours mounted so changing slides reuses loaded images.
  const neighbors = new Set([index, (index + 1) % images.length, (index - 1 + images.length) % images.length]);
  return images.map((src, i) => {
    if (!neighbors.has(i)) return null;
    const active = i === index;
    const image = propertyPhotoImageProps(src, fullscreen ? "full" : "card");
    const ready = image.unoptimized || /\/storage\/v1\/object\/public\/property-images\/[^/?]+\.webp(?:\?|$)/i.test(src);
    return <Image key={src + i} src={image.src} alt={active ? alt : ""} aria-hidden={!active}
      {...(fullscreen ? { width: 1600, height: 1600 } : { fill: true })}
      sizes={sizes} unoptimized={ready ? true : undefined} loading="eager" fetchPriority={active ? "high" : "low"}
      className={(fullscreen ? "max-h-full max-w-full h-auto w-auto object-contain" : cover ? "object-cover" : "object-contain") + (active ? "" : " invisible absolute pointer-events-none")} />;
  });
}
