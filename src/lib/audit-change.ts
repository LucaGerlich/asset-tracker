/**
 * Audit entries store a field change as `{ from, to }`, but a redacted field
 * is stored as a bare string. This reads both shapes so views can render them.
 */
export function changeSides(change: unknown): { from: unknown; to: unknown } {
  if (
    typeof change === "object" &&
    change !== null &&
    !Array.isArray(change) &&
    ("from" in change || "to" in change)
  ) {
    const sides = change as { from?: unknown; to?: unknown };
    return { from: sides.from, to: sides.to };
  }
  return { from: change, to: change };
}
