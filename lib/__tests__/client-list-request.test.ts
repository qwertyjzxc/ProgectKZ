import { describe, expect, it, vi } from "vitest";
import { readList } from "../client-list-request";

function stream(text: string) {
  const bytes = new TextEncoder().encode(text);
  return new Response(new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  }), { headers: { "Content-Type": "application/x-ndjson; charset=utf-8" } });
}

describe("client page delivery", () => {
  const page = { rows: [{ id: 1, name: "Иван" }, { id: 2 }], total: 2, byStatus: {}, byType: {} };
  it("keeps split UTF-8 characters and attaches tasks by client ID", async () => {
    const first = vi.fn();
    const actions = { 2: { id: 11, title: "Показ", due_date: "" } };
    const result = await readList(stream(JSON.stringify(page) + "\n" + JSON.stringify(actions) + "\n"), first);
    expect(first).toHaveBeenCalledWith(page);
    expect(result.rows[0].next_action).toBeNull();
    expect(result.rows[1].next_action).toEqual(actions[2]);
  });
  it("does not mistake an interrupted task request for an empty task list", async () => {
    await expect(readList(stream(JSON.stringify(page) + "\n"), vi.fn())).rejects.toThrow("задачи");
  });
  it("accepts a regular JSON page without an intermediate render", async () => {
    const first = vi.fn();
    expect(await readList(Response.json(page), first)).toEqual(page);
    expect(first).not.toHaveBeenCalled();
  });
});
