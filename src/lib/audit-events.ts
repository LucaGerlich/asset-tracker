import { AUDIT_ACTIONS, AUDIT_ENTITIES, createAuditLog } from "@/lib/audit-log";

/**
 * Small, fixed-shape audit entries for security-relevant events. Callers pass
 * names and identifiers only, never request bodies or values.
 */

/** A settings section was saved. Records key names only, never values. */
export async function auditSettingsChange(
  userId: string | null,
  section: string,
  changedKeys: readonly string[],
): Promise<void> {
  await createAuditLog({
    userId,
    action: AUDIT_ACTIONS.UPDATE,
    entity: AUDIT_ENTITIES.SETTINGS,
    entityId: null,
    details: { section, changedKeys: [...changedKeys] },
  });
}

export type PasswordFlowReason =
  "password_reset_requested" | "password_reset" | "password_set";

/** A password reset or password set flow ran. `userId` is null if unknown. */
export async function auditPasswordFlow(
  userId: string | null,
  reason: PasswordFlowReason,
): Promise<void> {
  await createAuditLog({
    userId,
    action: AUDIT_ACTIONS.PASSWORD_CHANGE,
    entity: AUDIT_ENTITIES.USER,
    entityId: userId,
    details: { reason },
  });
}

/**
 * A sign-in with wrong credentials. `userId` is set only if the account
 * exists. When this attempt engaged the lockout, the lock is recorded as well.
 */
export async function auditFailedSignIn(
  userId: string | null,
  lockEngaged: boolean,
): Promise<void> {
  await createAuditLog({
    userId,
    action: AUDIT_ACTIONS.LOGIN_FAILED,
    entity: AUDIT_ENTITIES.USER,
    entityId: userId,
    details: { reason: "invalid_credentials" },
  });

  if (lockEngaged && userId) {
    await createAuditLog({
      userId,
      action: AUDIT_ACTIONS.SECURITY_ALERT,
      entity: AUDIT_ENTITIES.USER,
      entityId: userId,
      details: { reason: "account_locked" },
    });
  }
}
