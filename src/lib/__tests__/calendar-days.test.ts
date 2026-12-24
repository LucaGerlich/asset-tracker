import { afterEach, describe, expect, it, vi } from "vitest";
import {
  coversDay,
  formatDay,
  isPastDay,
  reservedDuring,
  todayInputValue,
  utcDay,
} from "@/lib/calendar-days";

const TZ = process.env.TZ;

afterEach(() => {
  vi.useRealTimers();
  process.env.TZ = TZ;
});

describe("calendar days", () => {
  it("reads a date as its UTC day", () => {
    expect(utcDay("2031-05-01T23:59:00Z")).toEqual(new Date("2031-05-01"));
  });

  it("counts both ends of a period", () => {
    expect(reservedDuring("2031-05-01", "2031-05-01")).toEqual({
      startDate: { lt: new Date("2031-05-02") },
      endDate: { gte: new Date("2031-05-01") },
    });
  });

  it("treats today as not past", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2031-05-10T23:30:00Z"));
    expect(isPastDay("2031-05-10")).toBe(false);
    expect(isPastDay("2031-05-09")).toBe(true);
    expect(todayInputValue()).toBe("2031-05-10");
  });

  it("shows a day without shifting it", () => {
    expect(formatDay("2031-05-01T00:00:00Z")).toBe(
      new Date(2031, 4, 1).toLocaleDateString(),
    );
  });
});

describe("calendar cells", () => {
  it.each(["America/New_York", "Europe/Berlin", "Pacific/Auckland"])(
    "marks the booked days in %s",
    (zone) => {
      process.env.TZ = zone;
      const covered = [30, 31, 32, 35, 36].map((day) =>
        // A cell is local midnight; April 30 + n runs into May.
        coversDay(
          new Date(2031, 3, day),
          "2031-05-01T00:00:00.000Z",
          "2031-05-05T00:00:00.000Z",
        ),
      );
      expect(covered).toEqual([false, true, true, true, false]);
    },
  );

  it("shows a stored day unshifted west of UTC", () => {
    process.env.TZ = "America/New_York";
    expect(formatDay("2031-05-01T00:00:00Z")).toBe(
      new Date(2031, 4, 1).toLocaleDateString(),
    );
  });
});
