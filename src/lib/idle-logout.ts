/** Length of the warning window before the sign-out, in seconds. */
export const IDLE_WARNING_SECONDS = 60;

/** localStorage key shared by all tabs. */
export const IDLE_ACTIVITY_KEY = "idle-logout:last-activity";

/** Forget the stored activity time (call when the user signs out). */
export function clearIdleActivity(): void {
  try {
    window.localStorage.removeItem(IDLE_ACTIVITY_KEY);
  } catch {
    // Storage can be blocked; nothing to clear then.
  }
}

export type IdleState = "active" | "warning" | "expired";

/**
 * Where the idle clock stands. `minutes` of 0 (or less) means the feature is
 * off. A last activity in the future (clock change, another tab with a skewed
 * clock) counts as active.
 */
export function idleState(
  now: number,
  lastActivity: number,
  minutes: number,
): IdleState {
  if (minutes <= 0) return "active";
  const elapsed = now - lastActivity;
  if (elapsed < 0) return "active";
  const remaining = minutes * 60_000 - elapsed;
  if (remaining <= 0) return "expired";
  if (remaining <= IDLE_WARNING_SECONDS * 1000) return "warning";
  return "active";
}

/**
 * The activity time the idle clock starts from. A missing stored value (new
 * browser, cleared key, garbage, a time in the future) means a fresh start,
 * not an idle user, so it is `now`. A stored value is never older than the
 * start of the current session, so a time left over from an earlier session
 * cannot expire a fresh sign-in.
 */
export function effectiveLastActivity(
  stored: number | null,
  sessionStartedAt: number | null,
  now: number,
): number {
  if (stored === null || !Number.isFinite(stored) || stored > now) return now;
  if (
    sessionStartedAt !== null &&
    Number.isFinite(sessionStartedAt) &&
    sessionStartedAt <= now
  ) {
    return Math.max(stored, sessionStartedAt);
  }
  return stored;
}

/**
 * What to do when the sign-out call failed: if the server no longer has a
 * session (for example another tab signed out first) the user is out already.
 */
export function afterFailedSignOut(hasSession: boolean): "leave" | "retry" {
  return hasSession ? "retry" : "leave";
}
