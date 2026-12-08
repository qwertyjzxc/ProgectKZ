import { describe, expect, it } from "vitest";
import { isRentalEndingSoon, rentalEndAfterMonths, rentalStatus } from "@/lib/rental-period";

const period = { rental_start_date: "2026-12-03", rental_end_date: "2026-12-10" };

describe("rentalEndAfterMonths", () => {
  it("includes the first day of a new term and handles short months", () => {
    expect(rentalEndAfterMonths("2026-12-01", 1, true)).toBe("2026-12-31");
    expect(rentalEndAfterMonths("2026-12-08", 1, true)).toBe("2027-01-07");
    expect(rentalEndAfterMonths("2028-01-31", 1, true)).toBe("2028-02-29");
  });

  it("extends from the current end without moving into the following month", () => {
    expect(rentalEndAfterMonths("2026-08-31", 1)).toBe("2026-09-30");
    expect(rentalEndAfterMonths("2028-02-29", 12)).toBe("2029-02-28");
    expect(rentalEndAfterMonths("", 6)).toBeNull();
  });
});

describe("rentalStatus", () => {
  it("treats both the start date and the end date as active days", () => {
    expect(rentalStatus(period, "2026-12-02")).toBe("scheduled");
    expect(rentalStatus(period, "2026-12-03")).toBe("active");
    expect(rentalStatus(period, "2026-12-10")).toBe("active");
    expect(rentalStatus(period, "2026-12-11")).toBe("ended");
  });

  it("reports a released lease as ended and a legacy lease without dates as undated", () => {
    expect(rentalStatus({ ...period, rental_released_at: "2026-12-06T10:00:00Z" }, "2026-12-06")).toBe("ended");
    expect(rentalStatus({}, "2026-12-06")).toBe("undated");
  });
});

describe("isRentalEndingSoon", () => {
  it("includes active leases ending today or in exactly seven days", () => {
    expect(isRentalEndingSoon(period, "2026-12-03", 7)).toBe(true);
    expect(isRentalEndingSoon(period, "2026-12-10", 7)).toBe(true);
    expect(isRentalEndingSoon({ ...period, rental_end_date: "2026-12-11" }, "2026-12-03", 7)).toBe(false);
  });

  it("excludes past, scheduled, released and undated leases", () => {
    expect(isRentalEndingSoon(period, "2026-12-11", 7)).toBe(false);
    expect(isRentalEndingSoon({ ...period, rental_start_date: "2026-12-06" }, "2026-12-03", 7)).toBe(false);
    expect(isRentalEndingSoon({ ...period, rental_released_at: "2026-12-04T10:00:00Z" }, "2026-12-05", 7)).toBe(false);
    expect(isRentalEndingSoon({}, "2026-12-03", 7)).toBe(false);
  });
});
