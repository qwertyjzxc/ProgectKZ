import { describe, expect, it } from "vitest";
import { analyticsDayBound, dealReportingTime } from "../analytics-date";

describe("периоды аналитики по сделкам", () => {
  it("относит поздно внесённую сделку к месяцу фактического завершения", () => {
    const result = dealReportingTime("31.10.2026", "2026-11-02T08:00:00Z");
    expect(result).toBe(analyticsDayBound("2026-10-31"));
    expect(result).toBeLessThan(analyticsDayBound("2026-11-01")!);
  });

  it("различает время Алматы и отметку с явно заданным часовым поясом", () => {
    expect(dealReportingTime("1.11.2026 00:30", null)).toBe(Date.parse("2026-10-31T19:30:00Z"));
    expect(dealReportingTime("2026-11-01T00:30:00Z", null)).toBe(Date.parse("2026-11-01T00:30:00Z"));
  });

  it("для старой сделки без корректной даты завершения использует дату создания", () => {
    const created = "2026-11-02T08:00:00Z";
    expect(analyticsDayBound("2026-02-30")).toBeNull();
    expect(dealReportingTime("30.02.2026", created)).toBe(Date.parse(created));
    expect(dealReportingTime(null, created)).toBe(Date.parse(created));
  });
});
