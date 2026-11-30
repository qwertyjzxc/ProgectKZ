import { describe, it, expect } from "vitest";
import { countStatuses, summaryLine, viewingDateLabel, viewingLocalValue } from "../client-objects";

describe("подборка объектов клиента", () => {
  it("Подобрано — всего, Отправлено включает просмотренные", () => {
    const c = countStatuses([{ status: "picked" }, { status: "sent" }, { status: "viewed" }, { status: "picked" }, { status: "sent" }]);
    expect(c).toEqual({ picked: 5, sent: 3, viewed: 1 });
    expect(summaryLine(c)).toBe("Подобрано: 5 · Отправлено: 3 · Просмотрено: 1");
  });
  it("пустая подборка", () => {
    expect(summaryLine(countStatuses([]))).toBe("Подобрано: 0 · Отправлено: 0 · Просмотрено: 0");
  });
  it("считает фактические действия после отказа и отличает просмотр от отправки", () => {
    expect(countStatuses([
      { status: "rejected", sent_at: "2026-11-29", viewed_at: "2026-11-30" },
      { status: "viewing_scheduled", sent_at: null, viewed_at: null },
      { status: "viewed", sent_at: null, viewed_at: "2026-11-30" },
    ])).toEqual({ picked: 3, sent: 1, viewed: 2 });
  });
  it("показывает просмотр по Алматы независимо от часового пояса браузера", () => {
    expect(viewingLocalValue("2026-11-30T19:30:00Z")).toBe("2026-12-01T00:30");
    expect(viewingDateLabel("2026-11-30T19:30:00Z")).toBe("01.12.2026, 00:30");
    expect(viewingLocalValue("invalid")).toBe("");
  });
});
