import { describe, expect, it } from "vitest";
import {
  addDays,
  businessDayBounds,
  timeZoneOffset,
  businessToday,
  daysBetween,
  defaultGroupBy,
  endOfMonth,
  matchPreset,
  presetRange,
} from "@/lib/dates";
import {
  formatBusinessDate,
  formatMoney,
  formatMoneyCompact,
  formatPercent,
  formatQuantity,
  humanize,
  paymentMethodLabel,
} from "@/lib/format";

describe("money and number formatting", () => {
  it("formats decimal strings without float noise", () => {
    expect(formatMoney("1250.5")).toBe("Br 1,250.50");
    expect(formatMoney("0.1")).toBe("Br 0.10");
    expect(formatMoney("-45.00")).toBe("Br -45.00");
    expect(formatMoney("12", { symbol: false })).toBe("12.00");
  });

  it("shows a dash for missing or hidden values", () => {
    expect(formatMoney(null)).toBe("—");
    expect(formatMoney(undefined)).toBe("—");
    expect(formatMoney("")).toBe("—");
    expect(formatPercent(null)).toBe("—");
  });

  it("formats compact, quantity and percent values", () => {
    expect(formatMoneyCompact(12500)).toBe("Br 12.5K");
    expect(formatQuantity("2.500")).toBe("2.5");
    expect(formatQuantity("1.234")).toBe("1.234");
    expect(formatPercent("33.333")).toBe("33.3%");
  });

  it("labels enum values", () => {
    expect(paymentMethodLabel("MOBILE_MONEY")).toBe("Mobile money");
    expect(paymentMethodLabel("SOMETHING_NEW")).toBe("Something new");
    expect(humanize("PARTIALLY_RETURNED")).toBe("Partially returned");
  });

  it("formats business dates regardless of the device time zone", () => {
    expect(formatBusinessDate("2026-01-05")).toBe("Jan 5, 2026");
    expect(formatBusinessDate("2026-01-05", "short")).toBe("Jan 5");
  });
});

describe("business dates", () => {
  it("uses the business time zone for today", () => {
    // 22:30 UTC on Nov 20 is already Nov 21 in Addis Ababa (UTC+3).
    expect(businessToday(new Date("2026-11-20T22:30:00Z"))).toBe("2026-11-21");
    expect(businessToday(new Date("2026-11-20T20:00:00Z"))).toBe("2026-11-20");
  });

  it("does calendar arithmetic across months and leap years", () => {
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2028-03-01", -1)).toBe("2028-02-29");
    expect(endOfMonth("2026-02-10")).toBe("2026-02-28");
    expect(daysBetween("2026-01-01", "2026-12-31")).toBe(364);
  });

  it("computes presets relative to the business date", () => {
    const today = "2026-03-15";
    expect(presetRange("today", today)).toEqual({ from: today, to: today });
    expect(presetRange("last7", today)).toEqual({ from: "2026-03-09", to: today });
    expect(presetRange("thisMonth", today)).toEqual({ from: "2026-03-01", to: today });
    expect(presetRange("lastMonth", today)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(presetRange("thisYear", today)).toEqual({ from: "2026-01-01", to: today });
    expect(matchPreset({ from: "2026-03-09", to: today }, today)).toBe("last7");
    expect(matchPreset({ from: "2026-03-02", to: today }, today)).toBeNull();
  });

  it("chooses a readable grouping for the range length", () => {
    expect(defaultGroupBy({ from: "2026-03-01", to: "2026-03-31" })).toBe("day");
    expect(defaultGroupBy({ from: "2026-01-01", to: "2026-05-31" })).toBe("week");
    expect(defaultGroupBy({ from: "2025-01-01", to: "2026-03-31" })).toBe("month");
  });
});

describe("business day bounds", () => {
  it("covers whole business days in the business time zone", () => {
    expect(businessDayBounds({ from: "2026-11-01", to: "2026-11-21" })).toEqual({
      from: "2026-11-01T00:00:00.000+03:00",
      to: "2026-11-21T23:59:59.999+03:00",
    });
    expect(timeZoneOffset("2026-07-01", "Europe/London")).toBe("+01:00");
    expect(timeZoneOffset("2026-01-01", "UTC")).toBe("+00:00");
  });
});
