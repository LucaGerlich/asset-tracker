import { describe, it, expect } from "vitest";
import { advanceDueDate } from "../maintenance-schedule";
import { daysUntil } from "@/lib/calendar-days";

const d = (iso: string) => new Date(iso);

describe("advanceDueDate", () => {
  const now = d("2026-11-03T10:00:00Z");

  it("advances from the current due date while it is still in the future", () => {
    expect(advanceDueDate(d("2026-11-20T08:00:00Z"), "weekly", now)).toEqual(
      d("2026-11-27T08:00:00Z"),
    );
    expect(advanceDueDate(d("2026-11-20T08:00:00Z"), "daily", now)).toEqual(
      d("2026-11-21T08:00:00Z"),
    );
  });

  it("advances from now when the schedule is overdue, so it is not overdue again", () => {
    const next = advanceDueDate(d("2026-05-01T08:00:00Z"), "monthly", now);
    expect(next).toEqual(d("2026-12-03T10:00:00Z"));
    expect(next.getTime()).toBeGreaterThan(now.getTime());
  });

  it("clamps the day of month instead of overflowing into the next month", () => {
    expect(advanceDueDate(d("2027-01-31T08:00:00Z"), "monthly", now)).toEqual(
      d("2027-02-28T08:00:00Z"),
    );
    expect(advanceDueDate(d("2026-11-30T08:00:00Z"), "quarterly", now)).toEqual(
      d("2027-02-28T08:00:00Z"),
    );
  });

  it("keeps a leap-day due date valid when advancing a year", () => {
    const leapNow = d("2028-01-10T00:00:00Z");
    expect(
      advanceDueDate(d("2028-02-29T08:00:00Z"), "annually", leapNow),
    ).toEqual(d("2029-02-28T08:00:00Z"));
  });

  it("uses a 30 day fallback for an unknown frequency", () => {
    expect(advanceDueDate(d("2026-11-10T00:00:00Z"), "custom", now)).toEqual(
      d("2026-12-10T00:00:00Z"),
    );
  });
});

describe("daysUntil", () => {
  const noon = new Date(2026, 11, 24, 12, 0);

  it("counts calendar days, so the due day itself is not past", () => {
    expect(daysUntil("2026-12-24T00:00:00.000Z", noon)).toBe(0);
    expect(daysUntil("2026-12-23T00:00:00.000Z", noon)).toBe(-1);
    expect(daysUntil("2026-12-31T00:00:00.000Z", noon)).toBe(7);
  });
});

describe("advanceDueDate with the day the series started", () => {
  const now = d("2026-11-03T10:00:00Z");
  const series = (start: string, frequency: string, steps: number) => {
    const dates: string[] = [];
    let due = d(start);
    for (let i = 0; i < steps; i++) {
      due = advanceDueDate(due, frequency, now, d(start));
      dates.push(due.toISOString().slice(0, 10));
    }
    return dates;
  };

  it("returns to the 31st after shorter months", () => {
    expect(series("2027-01-31", "monthly", 3)).toEqual([
      "2027-02-28",
      "2027-03-31",
      "2027-04-30",
    ]);
  });

  it("does so for quarterly series", () => {
    expect(series("2026-11-30", "quarterly", 3)).toEqual([
      "2027-02-28",
      "2027-05-30",
      "2027-08-30",
    ]);
  });

  it("finds 29 February again in the next leap year", () => {
    expect(series("2028-02-29", "annually", 4)).toEqual([
      "2029-02-28",
      "2030-02-28",
      "2031-02-28",
      "2032-02-29",
    ]);
  });

  it("keeps the day of the series when completed late", () => {
    expect(
      advanceDueDate(
        d("2026-09-30"),
        "monthly",
        d("2026-11-03"),
        d("2026-08-31"),
      ),
    ).toEqual(d("2026-12-31"));
  });
});
