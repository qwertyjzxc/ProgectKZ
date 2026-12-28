"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";

// Keep navigation state only for the lifetime of the dashboard, never in storage.
const Memory = createContext<Map<string, unknown> | null>(null);

export function ListMemory({ children }: { children: ReactNode }) {
  const [values] = useState(() => new Map<string, unknown>());
  return <Memory.Provider value={values}>{children}</Memory.Provider>;
}

// Scoped to the dashboard so drafts are released on logout.
export function useDraftMemory() {
  const memory = useContext(Memory);
  const [local] = useState(() => new Map<string, unknown>());
  return memory ?? local;
}

export function useListState<T>(key: string, initial: T) {
  const memory = useContext(Memory);
  const [value, setValue] = useState<T>(() => memory?.has(key) ? memory.get(key) as T : initial);
  useEffect(() => { memory?.set(key, value); }, [memory, key, value]);
  return [value, setValue] as const;
}

export function useClearListState(prefix: string) {
  const memory = useContext(Memory);
  return () => {
    if (!memory) return;
    for (const key of memory.keys()) if (key.startsWith(prefix)) memory.delete(key);
  };
}

export function useListScroll(key: string, ready: boolean) {
  const memory = useContext(Memory);
  const container = useRef<HTMLDivElement>(null);
  const restored = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || !memory) return;
    const position = memory.get(key);
    const table = container.current;
    const save = () => memory.set(key, window.scrollY);
    const saveTable = () => {
      if (!table) return;
      memory.set(key + ".top", table.scrollTop);
      memory.set(key + ".left", table.scrollLeft);
    };
    const frame = requestAnimationFrame(() => {
      if (restored.current !== key && typeof position === "number") window.scrollTo(0, position);
      if (restored.current !== key && table) {
        table.scrollTop = Number(memory.get(key + ".top") ?? 0);
        table.scrollLeft = Number(memory.get(key + ".left") ?? 0);
      }
      restored.current = key;
      table?.addEventListener("scroll", saveTable, { passive: true });
      window.addEventListener("scroll", save, { passive: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      table?.removeEventListener("scroll", saveTable);
      window.removeEventListener("scroll", save);
    };
  }, [key, memory, ready]);
  return container;
}
