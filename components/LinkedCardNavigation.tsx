"use client";

import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import LinkedCardContent from "@/components/LinkedCardContent";
import { parseLinkedCard, type LinkedCardRef } from "@/lib/linked-card";

type Entry = { key: number; record: LinkedCardRef; onClosed?: () => void; trigger: HTMLElement | null };
type OpenCard = (href: string, onClosed?: () => void) => boolean;
const NavigationContext = createContext<OpenCard>(() => false);

export function useOpenLinkedCard() { return useContext(NavigationContext); }

function CardLayer({ entry, index, top, close }: { entry: Entry; index: number; top: boolean; close: (key: number) => void }) {
  const layer = useRef<HTMLDivElement>(null);
  useEffect(() => { if (top) layer.current?.focus({ preventScroll: true }); }, [top]);
  const onClose = useCallback(() => {
    entry.onClosed?.(); close(entry.key);
    requestAnimationFrame(() => { if (entry.trigger?.isConnected) entry.trigger.focus({ preventScroll: true }); });
  }, [entry, close]);
  return <div ref={layer} tabIndex={-1} inert={!top} className="fixed inset-0 outline-none" style={{ zIndex: 100 + index * 10 }}>
    <LinkedCardContent record={entry.record} onClose={onClose} />
  </div>;
}

export function LinkedCardProvider({ children }: { children: ReactNode }) {
  const [stack, setStack] = useState<Entry[]>([]);
  const nextKey = useRef(0);
  const open = useCallback<OpenCard>((href, onClosed) => {
    const record = parseLinkedCard(href);
    if (!record) return false;
    const entry = { key: ++nextKey.current, record, onClosed, trigger: document.activeElement instanceof HTMLElement ? document.activeElement : null };
    setStack(previous => {
      const current = previous[previous.length - 1];
      if (current && JSON.stringify(current.record) === JSON.stringify(record)) return previous;
      return [...previous, entry];
    });
    return true;
  }, []);
  const close = useCallback((key: number) => setStack(previous => previous.filter(entry => entry.key !== key)), []);
  return <NavigationContext.Provider value={open}>
    <div inert={stack.length > 0}>{children}</div>
    {stack.length > 0 && createPortal(stack.map((entry, index) => <CardLayer key={entry.key} entry={entry} index={index} top={index === stack.length - 1} close={close} />), document.body)}
  </NavigationContext.Provider>;
}

// Warm only the view module. The record itself is read after the user opens it.
function preloadCard(href: string) {
  const kind = parseLinkedCard(href)?.kind;
  const modules = {
    task: () => import("@/components/dashboard/TaskModal"),
    client: () => import("@/components/ClientViewModal"),
    deal: () => import("@/components/DealViewModal"),
    property: () => import("@/components/dashboard/OurObjectsTab"),
    owner: () => import("@/components/dashboard/OwnersWorkspace"),
    krisha: () => import("@/components/dashboard/KrishaObjectModal"),
  };
  if (kind) void modules[kind]().catch(() => {});
}

export function LinkedRecordLink({ href, onClick, onClosed, ...props }: Omit<ComponentProps<typeof Link>, "href"> & { href: string; onClosed?: () => void }) {
  const open = useOpenLinkedCard();
  return <Link {...props} href={href} prefetch={false}
    onPointerEnter={event => { props.onPointerEnter?.(event); preloadCard(href); }}
    onFocus={event => { props.onFocus?.(event); preloadCard(href); }}
    onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0 || props.target === "_blank") return;
    if (open(href, onClosed)) { event.preventDefault(); event.stopPropagation(); }
  }} />;
}
