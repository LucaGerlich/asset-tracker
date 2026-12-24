import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requireNotDemoMode,
  requirePermission,
  requireWritableOrg,
} from "@/lib/api-auth";
import {
  DUPLICATE_ASSET_MESSAGE,
  isUniqueViolation,
} from "@/lib/asset-duplicate";
import {
  UNDO_PERMISSIONS,
  customFieldKeys,
  isUndoEntity,
  recordedChanges,
} from "@/lib/audit-change";
import { REDACTED } from "@/lib/audit-log";
import { auditScope } from "@/lib/audit-scope";
import { undoUpdate } from "@/lib/audit-undo";
import { canEditCustomFields } from "@/lib/custom-fields";
import { apiErrorResponse, EntitlementError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { isRequestRefusal } from "@/lib/request-items";

function parseDetails(details: string | null): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(details ?? "");
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

const refused = (error: string, status: number) =>
  NextResponse.json({ error }, { status });

// POST /api/admin/audit-logs/[id]/revert
// Sets the fields of a recorded update back. Needs audit:view and the right to
// edit the item.
export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requirePermission("audit:view");
    await requireWritableOrg(user);
    const { id } = await params;

    // A caller without an organization owns no audit logs: never drop the
    // filter, it would let the undo reach any tenant's entry.
    const orgId = user.organizationId;
    if (!orgId) return refused("Audit log entry not found", 404);

    const entry = await prisma.audit_logs.findFirst({
      where: { id, ...auditScope(orgId) },
    });
    if (!entry) return refused("Audit log entry not found", 404);
    if (entry.action !== "UPDATE" || !entry.entityId) {
      return refused("Only updates can be undone", 400);
    }
    if (!isUndoEntity(entry.entity)) {
      return refused("Changes to this kind of record cannot be undone", 400);
    }
    const editor = await requirePermission(UNDO_PERMISSIONS[entry.entity]);

    const details = parseDetails(entry.details);
    const custom = customFieldKeys(details);
    if (
      Object.keys(custom).length > 0 &&
      !(await canEditCustomFields(editor))
    ) {
      throw new EntitlementError("custom_fields");
    }
    await undoUpdate({
      logId: entry.id,
      entity: entry.entity,
      entityId: entry.entityId,
      changes: recordedChanges(details),
      details,
      organizationId: orgId,
      userId: user.id ?? null,
    });

    // Secret values are not kept in the log, so they stay as they are.
    const lost = Object.entries(details.changes as Record<string, unknown>)
      .filter(([, change]) => change === REDACTED)
      .map(([field]) => (field === "licencekey" ? "The licence key" : field));
    return NextResponse.json({
      success: true,
      message: [
        "Change undone.",
        ...lost.map((field) => `${field} was not restored.`),
      ].join(" "),
    });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (isRequestRefusal(error)) return refused(error.message, error.status);
    if (isUniqueViolation(error)) {
      return refused(DUPLICATE_ASSET_MESSAGE, 409);
    }
    logger.error("POST /api/admin/audit-logs/[id]/revert error", { error });
    return refused("Failed to undo the change", 500);
  }
}

export const dynamic = "force-dynamic";
