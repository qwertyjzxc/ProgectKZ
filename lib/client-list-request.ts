import type { Client } from "./client-types";

export const PAGE_SIZE = 50;
export const clientTypes = {
  apartments: "Квартира,Квартиры",
  premises: "Помещение,Помещения",
  houses: "Земля,Дома,Дом",
};

export function listParams(types: string, order: string, offset: number, status: string) {
  const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(offset), dateOrder: order });
  if (types) params.set("types", types);
  if (status) params.set("completed", status);
  else params.set("allStatuses", "1");
  return params;
}

type Pending = { key: string; ctl: AbortController; response: Promise<Response | null>; timer: number };
const pendingKey = "clients:prefetch";
const headers = { Accept: typeof TextDecoderStream === "undefined" ? "application/json" : "application/x-ndjson" };

// Keep at most one speculative request within the current dashboard session.
export function discardPreview(memory: Map<string, unknown>) {
  const pending = memory.get(pendingKey) as Pending | undefined;
  if (!pending) return;
  clearTimeout(pending.timer);
  pending.ctl.abort();
  memory.delete(pendingKey);
}

export function prefetchList(memory: Map<string, unknown>, scope: string, url: string) {
  const key = scope + url;
  if ((memory.get(pendingKey) as Pending | undefined)?.key === key) return;
  discardPreview(memory);
  const ctl = new AbortController();
  const response = fetch(url, { signal: ctl.signal, headers }).catch(() => null);
  const timer = window.setTimeout(() => discardPreview(memory), 5000);
  memory.set(pendingKey, { key, ctl, response, timer });
}

export async function listResponse(memory: Map<string, unknown>, scope: string, url: string, signal: AbortSignal) {
  const pending = memory.get(pendingKey) as Pending | undefined;
  if (pending?.key === scope + url) {
    memory.delete(pendingKey);
    clearTimeout(pending.timer);
    signal.throwIfAborted();
    signal.addEventListener("abort", () => pending.ctl.abort(), { once: true });
    const response = await pending.response;
    if (response?.ok) return response;
  } else discardPreview(memory);
  return fetch(url, { signal, headers });
}

// The first line holds the page, the second contains only its next actions.
// TextDecoderStream handles Cyrillic characters split across network chunks.
type FirstPage = {
  rows: Client[];
  total: number;
  totalAll?: number | null;
  byType: Record<string, number>;
  byStatus: Record<string, number>;
  byStatusAll?: Record<string, number> | null;
};

export async function readList(response: Response, onPage: (page: FirstPage) => void) {
  if (!response.ok || !response.body || !response.headers.get("content-type")?.includes("application/x-ndjson")) {
    return response.json();
  }
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  let page: FirstPage | undefined;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error();
      buffer += value;
      const boundary = buffer.indexOf("\n");
      if (!page && boundary >= 0) {
        page = JSON.parse(buffer.slice(0, boundary)) as FirstPage;
        buffer = buffer.slice(boundary + 1);
        onPage(page);
      }
      if (page && buffer.includes("\n")) {
        const actions = JSON.parse(buffer);
        return { ...page, rows: page.rows.map((row: Client) => ({ ...row, next_action: actions[row.id] ?? null })) };
      }
    }
  } catch {
    throw new Error(page ? "Не удалось загрузить задачи клиентов" : "Не удалось загрузить клиентов");
  } finally {
    reader.releaseLock();
  }
}
