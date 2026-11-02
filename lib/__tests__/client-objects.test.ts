import { describe, it, expect } from "vitest";
import { countStatuses, summaryLine } from "../client-objects";

describe("подборка объектов клиента", () => {
  it("Подобрано — всего, Отправлено включает просмотренные", () => {
    const c = countStatuses([{ status: "picked" }, { status: "sent" }, { status: "viewed" }, { status: "picked" }, { status: "sent" }]);
    expect(c).toEqual({ picked: 5, sent: 3, viewed: 1 });
    expect(summaryLine(c)).toBe("Подобрано: 5 · Отправлено: 3 · Просмотрено: 1");
  });
  it("пустая подборка", () => {
    expect(summaryLine(countStatuses([]))).toBe("Подобрано: 0 · Отправлено: 0 · Просмотрено: 0");
  });
});
