"use client";

import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { partnerPhone } from "@/lib/partners";

function contactIndex() {
  const listeners = new Map<string, Set<() => void>>();
  const matches = new Map<string, boolean>();
  const pending = new Set<string>();
  let timer: number | undefined;
  let controller = new AbortController();
  function schedule(phone: string) {
    pending.add(phone);
    if (timer !== undefined) return;
    timer = window.setTimeout(async () => {
      timer = undefined;
      const numbers = [...pending].filter(key => listeners.has(key));
      pending.clear();
      const signal = controller.signal;
      for (let i = 0; i < numbers.length && !signal.aborted; i += 100) {
        const batch = numbers.slice(i, i + 100);
        try {
          const response = await fetch("/api/partners/match", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(batch), signal,
          });
          if (!response.ok) return;
          const found = new Set<string>(await response.json());
          if (signal.aborted) return;
          for (const key of batch) {
            matches.set(key, found.has(key));
            listeners.get(key)?.forEach(listener => listener());
          }
        } catch { return; }
      }
    }, 100);
  }
  function stop() {
    controller.abort();
    controller = new AbortController();
    window.clearTimeout(timer);
    timer = undefined;
    pending.clear();
  }
  return {
    get: (phone: string) => matches.get(phone) ?? false,
    subscribe(phone: string, listener: () => void) {
      if (!phone) return () => {};
      const set = listeners.get(phone) ?? new Set();
      listeners.set(phone, set);
      set.add(listener);
      if (!matches.has(phone)) schedule(phone);
      return () => {
        set.delete(listener);
        if (!set.size) listeners.delete(phone);
      };
    },
    refresh() {
      if (document.hidden) return;
      stop();
      matches.clear();
      for (const phone of listeners.keys()) schedule(phone);
    },
    stop,
  };
}
const Index = createContext<ReturnType<typeof contactIndex> | null>(null);

export function PartnerProvider({ children }: { children: ReactNode }) {
  const [index] = useState(contactIndex);
  useEffect(() => {
    window.addEventListener("partners-changed", index.refresh);
    document.addEventListener("visibilitychange", index.refresh);
    const timer = window.setInterval(index.refresh, 120000);
    return () => {
      window.removeEventListener("partners-changed", index.refresh);
      document.removeEventListener("visibilitychange", index.refresh);
      window.clearInterval(timer);
      index.stop();
    };
  }, [index]);
  return <Index.Provider value={index}>{children}</Index.Provider>;
}

function usePartnerKey(key: string) {
  const index = useContext(Index);
  return useSyncExternalStore(
    useCallback((listener: () => void) => index?.subscribe(key, listener) ?? (() => {}), [index, key]),
    () => index?.get(key) ?? false,
    () => false,
  );
}

export function useIsPartner(phone?: string | null, clientKey = "") {
  const byPhone = usePartnerKey(partnerPhone(phone));
  const byOrigin = usePartnerKey(clientKey);
  return byOrigin || byPhone;
}

export default function PartnerBadge({ phone, clientKey }: { phone?: string | null; clientKey?: string }) {
  return useIsPartner(phone, clientKey) ? (
    <span className="inline-flex rounded-md bg-blue-50 px-1.5 py-0.5 text-xs font-medium text-blue-700">Партнёр</span>
  ) : null;
}
