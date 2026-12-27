"use client";

import { useState } from "react";
import { safeKrishaImage } from "@/lib/krisha-preview-image";

export default function KrishaPhoto({ url, large = false }: { url: string; large?: boolean }) {
  const [failed, setFailed] = useState("");
  const src = safeKrishaImage(url);
  if (!src || failed === src) return null;
  return (
    // External listing images are displayed directly, without a server-side proxy.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt="Фото объекта" referrerPolicy="no-referrer" loading="lazy"
      onError={() => setFailed(src)}
      className={large ? "max-h-80 w-full rounded-lg bg-muted object-contain" : "absolute inset-0 size-full object-cover"} />
  );
}
