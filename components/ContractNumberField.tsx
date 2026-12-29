"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { catalogDirection } from "@/lib/deal-object-catalog";

type Hint = { last: string | null; next: string };

export function useContractNumber(category: string, initial = "", fillOnOpen = false) {
  const direction = catalogDirection(category);
  const [value, setValue] = useState(initial);
  const [automatic, setAutomatic] = useState(false);
  const [hint, setHint] = useState<Hint | null>(null);
  const [busy, setBusy] = useState(fillOnOpen && !initial && !!direction);
  const [failed, setFailed] = useState(false);
  const request = useRef<AbortController | null>(null);
  const changed = useRef(false);
  const loadedAt = useRef(0);

  const edit = useCallback((text: string) => {
    changed.current = true;
    setAutomatic(false);
    setValue(text);
  }, []);

  const load = useCallback(async (fill: boolean) => {
    if (!direction) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    if (fill) changed.current = false;
    setBusy(fill);
    setFailed(false);
    try {
      const response = await fetch("/api/contracts/next?category=" + direction, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]), cache: "no-store",
      });
      if (!response.ok) throw new Error();
      const result: Hint = await response.json();
      if (controller.signal.aborted) return;
      if (!/^№[0-9]{4,12}$/.test(result.next)) throw new Error();
      loadedAt.current = Date.now();
      setHint(result);
      if (fill && !changed.current) {
        setAutomatic(true);
        setValue(result.next);
      }
    } catch {
      if (!controller.signal.aborted) {
        setFailed(true);
        setHint(null);
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        if (!controller.signal.aborted) setBusy(false);
      }
    }
  }, [direction]);

  useEffect(() => {
    if (fillOnOpen && !initial && !changed.current) void load(true);
    return () => request.current?.abort();
  }, [load, fillOnOpen, initial]);

  return {
    direction, value, edit, automatic, busy, failed, hint,
    suggest: () => void load(true),
    inspect: () => {
      if (!request.current && Date.now() - loadedAt.current > 5000) void load(false);
    },
  };
}

export default function ContractNumberField({ field }: { field: ReturnType<typeof useContractNumber> }) {
  const id = useId();
  return (
    <div className="@container relative min-w-0">
      <div className="mb-1 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground">
        <label htmlFor={id}>Номер договора</label>
        {field.direction && <>
          <button type="button" aria-label="Последний номер договора" aria-describedby={id + "-hint"}
            onMouseEnter={field.inspect} onFocus={field.inspect} onClick={field.inspect}
            className="peer inline-flex size-3.5 items-center justify-center rounded-full border border-muted-foreground/40 text-[10px] hover:text-foreground focus-visible:text-foreground">i</button>
          <div id={id + "-hint"} role="tooltip"
            className="pointer-events-none absolute bottom-full left-0 z-30 mb-1 hidden max-w-full rounded-md border bg-card px-2 py-1 text-xs tabular-nums text-muted-foreground peer-hover:block peer-focus:block">
            {field.hint ? (field.hint.last ? "Последний " + field.hint.last : "Договоров пока нет")
              : field.failed ? "Номер недоступен" : "Загрузка…"}
          </div>
        </>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Input id={id} autoComplete="off" value={field.value} onChange={e => field.edit(e.target.value)}
          placeholder="№ договора" className="min-w-20 flex-1 text-sm tabular-nums" />
        {field.direction && (
          <Button variant="blue" onClick={field.suggest} disabled={field.busy}
            title="Подставить следующий номер договора" className="px-2 text-xs">
            {field.busy ? "Загрузка…" : <span>Подставить<span className="hidden @[14rem]:inline"> номер</span></span>}
          </Button>
        )}
      </div>
      {field.failed && <p role="status" className="mt-1 text-xs text-muted-foreground">Номер не получен. Повторите или введите вручную.</p>}
    </div>
  );
}
