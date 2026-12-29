"use client";

import { createContext, useContext } from "react";
import type { ComponentProps, KeyboardEvent, ReactNode } from "react";
import { cn } from "@/lib/utils";
import { popupOption, popupSurface, usePopover } from "./popover";

const MenuContext = createContext<ReturnType<typeof usePopover> | null>(null);

function menuItems(panel: HTMLDivElement | null) {
  return Array.from(panel?.querySelectorAll<HTMLButtonElement>(':is([role="menuitem"], [role="menuitemcheckbox"]):not(:disabled)') ?? []);
}

export function DropdownMenu({ children }: { children: ReactNode }) {
  const popover = usePopover();
  return <MenuContext.Provider value={popover}>{children}</MenuContext.Provider>;
}

export function DropdownMenuTrigger({ children, onClick, onKeyDown, ...props }: ComponentProps<"button">) {
  const menu = useContext(MenuContext);
  return (
    <button
      {...props}
      type="button"
      ref={menu?.setAnchor}
      data-slot="dropdown-menu-trigger"
      aria-haspopup="menu"
      aria-expanded={menu?.open ?? false}
      aria-controls={menu?.id}
      onClick={e => {
        e.stopPropagation();
        onClick?.(e);
        if (!menu || e.defaultPrevented) return;
        if (menu.open) menu.hide(true);
        else {
          menu.show();
          menuItems(menu.getPanel())[0]?.focus();
        }
      }}
      onKeyDown={e => {
        onKeyDown?.(e);
        if (!menu || e.defaultPrevented || !["ArrowDown", "ArrowUp"].includes(e.key)) return;
        e.preventDefault();
        menu.show();
        menuItems(menu.getPanel()).at(e.key === "ArrowUp" ? -1 : 0)?.focus();
      }}
    >{children}</button>
  );
}

export function DropdownMenuContent({ align = "start", className, children, ...props }: ComponentProps<"div"> & {
  align?: "start" | "end" | "center";
}) {
  const menu = useContext(MenuContext);
  if (!menu) return null;

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
      }
      menu?.hide(true);
      return;
    }
    const items = menuItems(event.currentTarget);
    if (!items.length || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    const current = items.findIndex(item => item === event.target);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1 :
      (current + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length;
    items[next]?.focus();
  }

  return (
    <div
      {...props}
      ref={el => menu.setPanel(el, align)}
      id={menu.id}
      popover="auto"
      role="menu"
      data-slot="dropdown-menu-content"
      onToggle={menu.onToggle}
      onKeyDown={onKeyDown}
      onClick={e => e.stopPropagation()}
      onPointerDown={e => e.stopPropagation()}
      className={cn(popupSurface, "min-w-32 p-1", className)}
    >{children}</div>
  );
}

export function DropdownMenuItem({ className, onClick, children, ...props }: ComponentProps<"button">) {
  const menu = useContext(MenuContext);
  return (
    <button
      {...props}
      type="button"
      role="menuitem"
      data-slot="dropdown-menu-item"
      tabIndex={-1}
      className={cn(popupOption, "flex w-full items-center gap-1.5 px-2 py-2 [&_svg]:shrink-0", className)}
      onClick={e => {
        e.stopPropagation();
        menu?.hide(true);
        onClick?.(e);
      }}
    >{children}</button>
  );
}
