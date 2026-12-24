/**
 * Reservations and item requests are booked by calendar day: days are counted
 * in UTC and both ends of a period are included.
 */

const DAY_MS = 24 * 60 * 60 * 1000;

/** Midnight UTC of the day the date falls on. */
export function utcDay(value: Date | string): Date {
  const date = new Date(value);
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
}

/** Whole days from the reader's today to a stored day; negative once past. */
export function daysUntil(day: Date | string, now = new Date()): number {
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((utcDay(day).getTime() - today) / DAY_MS);
}

/** True for a day before today. */
export function isPastDay(value: Date | string): boolean {
  return utcDay(value) < utcDay(new Date());
}

/**
 * Prisma filter for the reservations that share at least one day with the
 * period from `start` to `end`.
 */
export function reservedDuring(start: Date | string, end: Date | string) {
  return {
    startDate: { lt: new Date(utcDay(end).getTime() + DAY_MS) },
    endDate: { gte: utcDay(start) },
  };
}

/** True when a calendar cell (local midnight) shows one of the booked days. */
export function coversDay(
  cell: Date,
  start: Date | string,
  end: Date | string,
): boolean {
  const day = Date.UTC(cell.getFullYear(), cell.getMonth(), cell.getDate());
  return day >= utcDay(start).getTime() && day <= utcDay(end).getTime();
}

/** Today as the value of a date input, for `min`. */
export function todayInputValue(): string {
  return new Date().toISOString().slice(0, 10);
}

/** A stored day in the reader's date format, without a time zone shift. */
export function formatDay(value: Date | string): string {
  return new Date(value).toLocaleDateString(undefined, { timeZone: "UTC" });
}
