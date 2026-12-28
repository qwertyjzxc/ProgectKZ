"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import { propertyPhotoImageProps } from "@/lib/property-photos";
import PropertyPhotoSlides from "@/components/PropertyPhotoSlides";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEscapeKey } from "@/lib/use-escape";

export default function PropertyPhotoViewer({ images, initialIndex = 0, onClose }: {
  images: string[]; initialIndex?: number; onClose: () => void;
}) {
  const [index, setIndex] = useState(initialIndex);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const touchStart = useRef<number | null>(null);
  const hasImages = images.length > 0;
  const active = Math.min(Math.max(0, index), Math.max(0, images.length - 1));
  const move = (step: number) => {
    if (images.length > 1) setIndex(value => (Math.min(Math.max(0, value), images.length - 1) + step + images.length) % images.length);
  };

  useEscapeKey(onClose, hasImages);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    const previousFocus = document.activeElement;
    dialog.showModal();
    return () => {
      if (dialog.open) dialog.close();
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) {
        previousFocus.focus({ preventScroll: true });
      }
    };
  }, [hasImages]);

  if (!hasImages) return null;
  return (
    <dialog ref={dialogRef} aria-modal="true" aria-label="Фотографии объекта"
      className="fixed inset-0 m-0 hidden h-dvh w-screen max-h-none max-w-none flex-col overflow-hidden border-0 bg-[#eef0f2] text-foreground p-3 backdrop:bg-[#eef0f2] dark:bg-[#2b2e32] dark:backdrop:bg-[#2b2e32] open:flex sm:p-5"
      onClick={event => { event.stopPropagation(); if (event.target instanceof Element && !event.target.closest("button, img")) onClose(); }}
      onCancel={event => { event.preventDefault(); onClose(); }}
      onKeyDown={event => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        } else if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
          event.preventDefault();
          event.stopPropagation();
          move(event.key === "ArrowRight" ? 1 : -1);
        }
      }}>
      <div className="flex items-center justify-between gap-3 p-2">
        <span aria-live="polite" className="rounded-lg border bg-card px-3 py-2 text-sm font-medium tabular-nums">Фото {active + 1} из {images.length}</span>
        <button autoFocus type="button" onClick={onClose} aria-label="Закрыть фотографии" className="rounded-lg border bg-card p-2.5 hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"><X /></button>
      </div>
      <div className="relative flex min-h-0 flex-1 items-center justify-center touch-pan-y"
        onTouchStart={event => { touchStart.current = event.touches.length === 1 ? event.touches[0].clientX : null; }}
        onTouchCancel={() => { touchStart.current = null; }}
        onTouchEnd={event => {
          const start = touchStart.current;
          touchStart.current = null;
          if (start === null || !event.changedTouches.length) return;
          const distance = event.changedTouches[0].clientX - start;
          if (Math.abs(distance) > 60) move(distance < 0 ? 1 : -1);
        }}>
        <PropertyPhotoSlides images={images} index={active} sizes="100vw" alt={`Фото ${active + 1}`} fullscreen />
        {images.length > 1 && <>
          <button type="button" onClick={() => move(-1)} aria-label="Предыдущее фото" className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full border bg-card p-3 shadow-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"><ChevronLeft /></button>
          <button type="button" onClick={() => move(1)} aria-label="Следующее фото" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full border bg-card p-3 shadow-sm hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"><ChevronRight /></button>
        </>}
      </div>
      {images.length > 1 && <div className="flex shrink-0 gap-2 overflow-x-auto pt-3">
        {images.map((image, i) => (
          <button type="button" key={image + i} onClick={() => setIndex(i)} aria-label={`Фото ${i + 1}`} aria-pressed={i === active}
            className={"relative size-16 shrink-0 overflow-hidden rounded border-2 sm:h-20 sm:w-24 " + (i === active ? "border-blue-400" : "border-transparent opacity-70")}>
            <Image {...propertyPhotoImageProps(image, "thumb")} alt="" fill sizes="96px" className="object-cover" />
          </button>
        ))}
      </div>}
    </dialog>
  );
}
