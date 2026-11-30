"use client";

import { useCallback, useEffect, useId, useEffectEvent, useRef, useState } from "react";
import type { ToggleEvent } from "react";

export const menuSurface = "overflow-auto rounded-xl border border-border bg-popover text-popover-foreground shadow-lg";
export const popupSurface = "m-0 fixed inset-auto max-w-[var(--popup-width,calc(100vw-1rem))] " + menuSurface;
export const popupOption = "rounded-md text-left text-sm outline-none hover:bg-blue-50 focus-visible:bg-blue-50 dark:hover:bg-accent dark:focus-visible:bg-accent";
export const pickerTrigger = "inline-flex h-9 w-full min-w-0 items-center gap-2 rounded-lg border border-input bg-card px-3 text-left text-sm text-foreground outline-none transition-colors hover:border-blue-400 focus-visible:border-blue-500 focus-visible:ring-2 focus-visible:ring-blue-500/30 disabled:cursor-not-allowed disabled:opacity-50";

export function usePopover({ matchWidth = false, heightLimit = 320 }: { matchWidth?: boolean; heightLimit?: number } = {}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const anchorRef = useRef<HTMLElement | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const align = useRef<"start" | "end" | "center">("start");
  const setAnchor = useCallback((element: HTMLElement | null) => {
    anchorRef.current = element;
  }, []);
  const setPanel = useCallback((element: HTMLDivElement | null, placement: "start" | "end" | "center" = "start") => {
    panelRef.current = element;
    align.current = placement;
  }, []);
  const getPanel = useCallback(() => panelRef.current, []);

  const place = () => {
    const anchor = anchorRef.current;
    const panel = panelRef.current;
    if (!anchor || !panel) return;

    const rect = anchor.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight;
    const margin = 8;
    const gap = 4;
    panel.style.setProperty("--popup-width", `${Math.max(0, viewportWidth - margin * 2)}px`);
    if (matchWidth) panel.style.minWidth = `${Math.min(rect.width, viewportWidth - margin * 2)}px`;

    const below = Math.max(0, viewportHeight - rect.bottom - gap - margin);
    const above = Math.max(0, rect.top - gap - margin);
    const naturalHeight = Math.min(panel.scrollHeight + 2, heightLimit);
    const useAbove = naturalHeight > below && above > below;
    panel.style.maxHeight = `${Math.min(heightLimit, useAbove ? above : below)}px`;
    const left = align.current === "end" ? rect.right - panel.offsetWidth :
      align.current === "center" ? rect.left + (rect.width - panel.offsetWidth) / 2 : rect.left;
    panel.style.left = `${Math.max(margin, Math.min(left, viewportWidth - panel.offsetWidth - margin))}px`;
    panel.style.top = `${useAbove ? rect.top - panel.offsetHeight - gap : rect.bottom + gap}px`;
  };

  const refresh = useEffectEvent(place);
  useEffect(() => {
    if (!open) return;
    const reposition = () => refresh();
    const observer = new ResizeObserver(reposition);
    if (anchorRef.current) observer.observe(anchorRef.current);
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
    };
  }, [open]);

  return {
    id, open, setAnchor, setPanel, getPanel, place,
    show() {
      const panel = panelRef.current;
      const anchor = anchorRef.current;
      if (!panel || !anchor || panel.matches(":popover-open")) return;
      const showPopover = panel.showPopover as (options?: { source: HTMLElement }) => void;
      showPopover.call(panel, { source: anchor });
      place();
    },
    hide(focusAnchor = false) {
      if (panelRef.current?.matches(":popover-open")) panelRef.current.hidePopover();
      if (focusAnchor) anchorRef.current?.focus({ preventScroll: true });
    },
    onToggle(event: ToggleEvent<HTMLDivElement>) {
      setOpen(event.newState === "open");
    },
  };
}
