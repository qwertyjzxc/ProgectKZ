"use client";

import { useEffect, useState } from "react";

export function useLinkedRecord<T>(url: string | null, listedRecord: T | undefined) {
  const [result, setResult] = useState<{ url: string; record?: T; error?: string }>();
  const requestUrl = listedRecord ? null : url;

  useEffect(() => {
    if (!requestUrl) return;
    const controller = new AbortController();
    fetch(requestUrl, { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error(response.status === 403 || response.status === 404
          ? "Запись недоступна" : "Не удалось открыть запись");
        const data = await response.json();
        const record = Array.isArray(data) ? data[0] : data;
        if (!record) throw new Error("Запись недоступна");
        if (!controller.signal.aborted) setResult({ url: requestUrl, record });
      })
      .catch(error => {
        if (!controller.signal.aborted) setResult({ url: requestUrl, error: error.message });
      });
    return () => controller.abort();
  }, [requestUrl]);

  const current = result?.url === url ? result : undefined;
  return { record: listedRecord ?? current?.record, error: listedRecord ? undefined : current?.error };
}
