import { describe, expect, it } from "vitest";
import { analyticsAlmatyCalendar, analyticsDayBound, dealReportingDirection, dealReportingTime } from "../analytics-date";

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

  it("использует историческое время Алматы для дня, месяца и времени сделки", () => {
    expect(analyticsDayBound("2024-02-29")).toBe(Date.parse("2024-02-28T18:00:00Z"));
    expect(analyticsDayBound("2024-02-29", true)).toBe(Date.parse("2024-02-29T18:59:59.999Z"));
    expect(analyticsDayBound("2024-03-01")).toBe(Date.parse("2024-02-29T19:00:00Z"));
    const historical = dealReportingTime("2023-04-01T00:30:00.125", null);
    expect(historical).toBe(Date.parse("2023-03-31T18:30:00.125Z"));
    expect(analyticsAlmatyCalendar(historical).toISOString()).toBe("2023-04-01T00:30:00.125Z");
  });

  it("для старой сделки без корректной даты завершения использует дату создания", () => {
    const created = "2026-11-02T08:00:00Z";
    expect(analyticsDayBound("2026-02-30")).toBeNull();
    expect(dealReportingTime("30.02.2026", created)).toBe(Date.parse(created));
    expect(dealReportingTime("2026-02-30T14:00:00Z", created)).toBe(Date.parse(created));
    expect(dealReportingTime(null, created)).toBe(Date.parse(created));
  });

  it("нормализует направление и отдельно оставляет сделки без категории", () => {
    expect(dealReportingDirection(" Продажа ", "clients_arenda")).toBe("pokupka");
    expect(dealReportingDirection("prodaja", null)).toBe("pokupka");
    expect(dealReportingDirection("", "clients_arenda")).toBe("arenda");
    expect(dealReportingDirection("", null)).toBeNull();
  });
});
