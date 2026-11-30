"use client";

import { useLayoutEffect } from "react";
import type { ReactNode, RefObject } from "react";
import { cn } from "@/lib/utils";
import { popupSurface, usePopover } from "./popover";

export function SuggestionPopup({ anchor, open, children }: {
  anchor: RefObject<HTMLInputElement | null>;
  open: boolean;
  children: ReactNode;
}) {
  const { setAnchor, setPanel, show: showPopover, hide: hidePopover, onToggle, place } = usePopover({ matchWidth: true });
  useLayoutEffect(() => {
    setAnchor(anchor.current);
    if (open) {
      showPopover();
      place();
    } else {
      hidePopover();
    }
  });

  return (
    <div ref={setPanel} popover="auto" onToggle={onToggle}
      className={cn(popupSurface, "w-0 p-1 text-sm")}>
      <ul>{children}</ul>
    </div>
  );
}
