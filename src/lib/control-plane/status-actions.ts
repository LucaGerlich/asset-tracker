// src/lib/control-plane/status-actions.ts
import { z } from "zod";

export const STATUS_ACTIONS = ["suspend", "lock", "reactivate"] as const;

export type StatusAction = (typeof STATUS_ACTIONS)[number];

export const statusActionSchema = z.strictObject({
  action: z.enum(STATUS_ACTIONS),
});

export interface StatusFields {
  suspendedAt: Date | null;
  lockedAt: Date | null;
}

/** Only the columns that change; an empty patch means "already there". */
export interface StatusPatch {
  suspendedAt?: Date | null;
  lockedAt?: Date | null;
}

/**
 * The control plane's status transitions, applied to the current state.
 * Every action is idempotent and none touches the operator-owned `isActive`.
 *
 * Vocabulary: the control plane's "suspended" is the core's `read_only` (the
 * core locks itself after the 14 day grace period); `lock` (`locked_out`) is
 * set by the operator only.
 *
 * - suspend: starts the read-only grace period, but only for an org that is
 *   neither suspended nor locked (a repeated suspend must not restart it).
 * - lock: sets `lockedAt` once; the first lock time is kept.
 * - reactivate: clears both `lockedAt` and `suspendedAt`.
 */
export function statusActionPatch(
  org: StatusFields,
  action: StatusAction,
  now: Date,
): StatusPatch {
  if (action === "suspend") {
    return !org.lockedAt && !org.suspendedAt ? { suspendedAt: now } : {};
  }

  if (action === "lock") {
    return org.lockedAt ? {} : { lockedAt: now };
  }

  return {
    ...(org.lockedAt ? { lockedAt: null } : {}),
    ...(org.suspendedAt ? { suspendedAt: null } : {}),
  };
}
