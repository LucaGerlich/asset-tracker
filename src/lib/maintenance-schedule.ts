/**
 * Add months to a UTC date and set the given day of the month, clamped to the
 * target month's length.
 */
function addMonthsClamped(date: Date, months: number, day: number): Date {
  const next = new Date(date);
  // Park on day 1 so setUTCMonth cannot overflow into the following month.
  next.setUTCDate(1);
  next.setUTCMonth(next.getUTCMonth() + months);
  const daysInTarget = new Date(
    Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0),
  ).getUTCDate();
  next.setUTCDate(Math.min(day, daysInTarget));
  return next;
}

function addDays(date: Date, days: number): Date {
  const next = new Date(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

/**
 * The due date that follows completing a maintenance schedule.
 *
 * The step starts from whichever is later, the current due date or `now`: a
 * schedule completed late must not land on a date that is already in the past
 * (it would be overdue again immediately). Month-based steps clamp to the end
 * of shorter months (Jan 31 + 1 month = Feb 28/29) instead of overflowing, and
 * take the day of the month from `startDate`, the day the series started with,
 * so that a series on the 31st returns to it after a shorter month.
 *
 * daily +1 day, weekly +7 days, monthly +1 month, quarterly +3 months,
 * annually +12 months; any other value falls back to +30 days.
 */
export function advanceDueDate(
  currentDue: Date,
  frequency: string,
  now: Date = new Date(),
  startDate: Date | null = null,
): Date {
  const base = currentDue.getTime() > now.getTime() ? currentDue : now;
  const day = (startDate ?? base).getUTCDate();
  switch (frequency) {
    case "daily":
      return addDays(base, 1);
    case "weekly":
      return addDays(base, 7);
    case "monthly":
      return addMonthsClamped(base, 1, day);
    case "quarterly":
      return addMonthsClamped(base, 3, day);
    case "annually":
      return addMonthsClamped(base, 12, day);
    default:
      return addDays(base, 30);
  }
}

interface LoggedSchedule {
  title: string;
  frequency: string;
  nextDueDate: Date | null;
  estimatedCost: unknown;
  isActive: boolean;
  description: string | null;
  user?: { firstname: string; lastname: string } | null;
}

/** What an edit changed, with the assignee by name. For the audit log. */
export function scheduleChanges(
  before: LoggedSchedule,
  after: LoggedSchedule,
): Record<string, { from: string | null; to: string | null }> {
  const read = (s: LoggedSchedule) => ({
    title: s.title,
    frequency: s.frequency,
    nextDueDate: s.nextDueDate?.toISOString().slice(0, 10) ?? null,
    estimatedCost: s.estimatedCost == null ? null : String(s.estimatedCost),
    isActive: String(s.isActive),
    description: s.description ?? null,
    assignee: s.user ? `${s.user.firstname} ${s.user.lastname}` : null,
  });
  const from: Record<string, string | null> = read(before);
  const to: Record<string, string | null> = read(after);
  return Object.fromEntries(
    Object.keys(from)
      .filter((key) => from[key] !== to[key])
      .map((key) => [key, { from: from[key], to: to[key] }]),
  );
}
