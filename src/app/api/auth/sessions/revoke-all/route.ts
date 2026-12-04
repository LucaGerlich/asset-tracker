import { NextResponse } from "next/server";
import { requireApiAuth, requireNotDemoMode } from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { revokeOtherSessions } from "@/lib/session-tracking";
import { getCurrentSessionId } from "@/lib/current-session";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { logger } from "@/lib/logger";

/**
 * POST /api/auth/sessions/revoke-all
 * Revoke all sessions except the current one.
 * The session to keep is the caller's own, determined on the server; a body
 * is not read.
 */
// The request is intentionally unused: a client-supplied session id is never trusted.
export async function POST(_req?: Request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAuth();

    if (!user.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const currentSessionId = await getCurrentSessionId();
    if (!currentSessionId) {
      return NextResponse.json(
        { error: "No current session found" },
        { status: 400 },
      );
    }

    const revokedCount = await revokeOtherSessions(user.id, currentSessionId);

    await createAuditLog({
      userId: user.id,
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.USER,
      entityId: user.id,
      details: {
        type: "session_revoke_all",
        revokedCount,
        keptSessionId: currentSessionId,
      },
    });

    return NextResponse.json({ success: true, revokedCount });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Failed to revoke all sessions", { error });
    return NextResponse.json(
      { error: "Failed to revoke sessions" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
