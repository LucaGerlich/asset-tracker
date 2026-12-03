import { recordFailedAttempt } from "@/lib/account-lockout";
import { auditFailedSignIn } from "@/lib/audit-events";
import { getClientIp } from "@/lib/client-ip";
import {
  findUserByLoginIdentifier,
  lockoutKeyFor,
} from "@/lib/login-identifier";
import { recordLoginAttempt } from "@/lib/suspicious-activity";

/**
 * Everything that happens after a sign-in with wrong credentials: count the
 * attempt under the lockout key, write the audit entries (and the lock alert
 * when this attempt engaged the lock) and feed the suspicious-activity check.
 * Lives outside the BetterAuth hook so it can be tested.
 */
export async function handleFailedSignIn(
  identifier: string,
  headers: Headers | undefined,
): Promise<void> {
  const failedUser = await findUserByLoginIdentifier(identifier, {
    userid: true,
    email: true,
  });
  const failedAttempt = await recordFailedAttempt(
    lockoutKeyFor(identifier, failedUser),
  );
  await auditFailedSignIn(failedUser?.userid ?? null, failedAttempt.locked);

  // Record failed attempt for suspicious activity detection (IP-based)
  const failedIp = headers ? getClientIp(headers) : "unknown";
  const failedUa = headers?.get("user-agent") || "unknown";
  recordLoginAttempt(null, failedIp, failedUa, false);
}
