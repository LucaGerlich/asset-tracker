/** Length of the warning window before the sign-out, in seconds. */
export const IDLE_WARNING_SECONDS = 60;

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
