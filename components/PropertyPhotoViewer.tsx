"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { propertyPhotoImageProps } from "@/lib/property-photos";
import PropertyPhotoSlides from "@/components/PropertyPhotoSlides";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEscapeKey } from "@/lib/use-escape";

export default function PropertyPhotoViewer({ images, initialIndex = 0, onClose }: {
  images: string[]; initialIndex?: number; onClose: () => void;
}) {
  const [index, setIndex] = useState(initialIndex);
  const move = (step: number) => setIndex(value => (value + step + images.length) % images.length);
  useEscapeKey(onClose);
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        setIndex(value => (value + (event.key === "ArrowRight" ? 1 : -1) + images.length) % images.length);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [images.length]);
  if (!images.length) return null;
  return (
    <div role="dialog" aria-modal="true" aria-label="Фотографии объекта"
      className="fixed inset-0 z-[100] flex flex-col bg-black/95 text-white p-3 sm:p-5" onClick={event => {
        event.stopPropagation();
        if (event.target instanceof Element && !event.target.closest("button, img")) onClose();
      }}>
      <div className="flex items-center justify-between p-2">
        <span className="text-sm font-medium tabular-nums">Фотографии <span className="ml-2 rounded-md bg-white/10 px-2 py-1 text-white/90">{index + 1} / {images.length}</span></span>
        <button autoFocus type="button" onClick={onClose} aria-label="Закрыть фотографии" className="rounded-lg bg-white/15 p-2.5 hover:bg-white/25 focus-visible:ring-2 focus-visible:ring-white"><X /></button>
      </div>
      <div className="relative flex flex-1 min-h-0 items-center justify-center">
        <PropertyPhotoSlides images={images} index={index} sizes="100vw" alt={`Фото ${index + 1}`} fullscreen />
        {images.length > 1 && <>
          <button type="button" onClick={() => move(-1)} aria-label="Предыдущее фото" className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-3"><ChevronLeft /></button>
          <button type="button" onClick={() => move(1)} aria-label="Следующее фото" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-3"><ChevronRight /></button>
        </>}
      </div>
      {images.length > 1 && <div className="flex gap-2 overflow-x-auto pt-3">
        {images.map((image, i) => (
          <button type="button" key={image + i} onClick={() => setIndex(i)} aria-label={`Фото ${i + 1}`} aria-pressed={i === index}
            className={"relative size-16 shrink-0 overflow-hidden rounded border-2 sm:h-20 sm:w-24 " + (i === index ? "border-blue-400" : "border-transparent opacity-70")}>
            <Image {...propertyPhotoImageProps(image, "thumb")} alt="" fill sizes="96px" className="object-cover" />
          </button>
        ))}
      </div>}
    </div>
  );
}
