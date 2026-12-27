import { describe, it, expect } from "vitest";
import { parseDueMs, dueTime, dueDateLabel, almatyDayBounds } from "../almaty";

describe("parseDueMs", () => {
  it("срок без пояса читается как Алматы (UTC+5)", () => {
    expect(parseDueMs("2026-10-15T12:00")).toBe(Date.parse("2026-10-15T07:00:00Z"));
  });
  it("срок без времени действует до конца дня", () => {
    expect(parseDueMs("2026-10-15")).toBe(Date.parse("2026-10-15T18:59:59Z"));
    expect(parseDueMs("15.10.2026")).toBe(Date.parse("2026-10-15T18:59:59Z"));
  });
  it("пусто и мусор → null", () => {
    expect(parseDueMs("")).toBeNull();
    expect(parseDueMs("когда-нибудь")).toBeNull();
  });
});

describe("dueTime / dueDateLabel", () => {
  it("переводит дату и время из UTC и распознаёт старый формат задачи", () => {
    expect(dueTime("2026-10-14T22:15:00Z")).toBe("03:15");
    expect(dueDateLabel("2026-10-14T22:15:00Z", true)).toBe("15.10.2026");
    expect(parseDueMs("15.10.2026, 3:15")).toBe(Date.parse("2026-10-14T22:15:00Z"));
  });
  it("достаёт время и дату", () => {
    expect(dueTime("2026-10-15T12:00")).toBe("12:00");
    expect(dueTime("2026-10-15")).toBe("");
    expect(dueDateLabel("2026-10-15T12:00")).toBe("15.10");
    expect(dueDateLabel("2026-10-15", true)).toBe("15.10.2026");
    expect(dueDateLabel("5.9.2026", true)).toBe("05.09.2026");
  });
});

describe("almatyDayBounds", () => {
  it("день по Алматы, а не по UTC", () => {
    // 22:00 UTC 14 окт = 03:00 15 окт по Алматы
    const b = almatyDayBounds(new Date("2026-10-14T22:00:00Z"));
    expect(b.start).toBe(Date.parse("2026-10-14T19:00:00Z"));
    expect(b.end - b.start).toBe(86_399_999);
  });
});
