"use client";

import { useEffect, useState } from "react";
import ConfirmDialog from "@/components/ConfirmDialog";
import { useEscapeKey } from "@/lib/use-escape";

// Tab memory only. Do not write contacts or files to persistent browser storage.
import { useDraftMemory } from "@/lib/list-memory";

export function useFormDraft<T extends object>(
  key: string | null, fields: T, restore: (values: T) => void,
  busy: boolean, close?: () => void,
) {
  const drafts = useDraftMemory();
  const [pending, setPending] = useState(() => key ? drafts.get(key) as T | undefined : undefined);
  const [discard, setDiscard] = useState(false);
  const [initial] = useState(() => JSON.stringify(fields));
  const dirty = JSON.stringify(fields) !== initial;
  useEffect(() => {
    if (!key || pending) return;
    if (dirty) drafts.set(key, fields);
    else drafts.delete(key);
  }, [dirty, drafts, fields, key, pending]);

  useEffect(() => {
    if (!dirty && !busy) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty, busy]);

  const clear = () => { if (key) drafts.delete(key); };
  const cancel = () => {
    if (busy) return;
    if (dirty) setDiscard(true);
    else close?.();
  };
  const dismiss = () => {
    if (busy) return;
    if (key) close?.();
    else cancel();
  };
  useEscapeKey(dismiss, !pending && !discard);
  const dialogs = <>
    <ConfirmDialog open={!!pending} title="Остался черновик"
      message="Продолжить заполнение с того места, где остановились?"
      confirmLabel="Начать заново" cancelLabel="Продолжить"
      onConfirm={() => { clear(); setPending(undefined); }}
      onCancel={() => { if (pending) restore(pending); setPending(undefined); }} />
    <ConfirmDialog open={discard} title="Отменить изменения?"
      message="Несохранённые данные будут потеряны."
      confirmLabel="Сбросить и закрыть" cancelLabel="Продолжить"
      onConfirm={() => { clear(); close?.(); }} onCancel={() => setDiscard(false)} />
  </>;
  return { dismiss, clear, cancel, dialogs };
}
