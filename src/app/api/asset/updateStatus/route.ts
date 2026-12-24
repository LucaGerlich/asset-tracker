import type { NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import prisma from "../../../../lib/prisma";
import { logger, logCatchError } from "@/lib/logger";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  isStatusChangeAllowed,
  TRANSITION_NOT_ALLOWED_MESSAGE,
} from "@/lib/status-transitions";
import {
  createAuditLogWithDiff,
  AUDIT_ACTIONS,
  AUDIT_ENTITIES,
} from "@/lib/audit-log";
import { triggerWebhook } from "@/lib/webhooks";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { checkVersion, CONFLICT_MESSAGE } from "@/lib/concurrency";
import { lockItem } from "@/lib/item-lock";

const MAX_COMMENT_LENGTH = 1000;

// PUT /api/asset/updateStatus
// Body: { assetId: string, statusTypeId?: string, statusName?: string,
//         comment?: string } - the comment goes into the asset's history.
export async function PUT(req: NextRequest) {
  const startTime = Date.now();

  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requirePermission("asset:edit");
    await requireWritableOrg(user);
    const orgId = user.organizationId;

    const { assetId, statusTypeId, statusName, comment, _expectedVersion } =
      await req.json();

    if (!assetId || (!statusTypeId && !statusName)) {
      logger.warn("PUT /api/asset/updateStatus - Invalid request", {
        type: "validation_error",
        hasAssetId: !!assetId,
        hasStatusTypeId: !!statusTypeId,
        hasStatusName: !!statusName,
      });
      return new Response(
        JSON.stringify({
          error: "assetId and statusTypeId or statusName are required",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    // A caller without an organization owns no assets and no statuses.
    if (!orgId) {
      return new Response(JSON.stringify({ error: "Asset not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (
      (statusTypeId != null && typeof statusTypeId !== "string") ||
      (statusName != null && typeof statusName !== "string")
    ) {
      return new Response(
        JSON.stringify({
          error: "statusTypeId and statusName must be strings",
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    if (
      comment != null &&
      (typeof comment !== "string" || comment.length > MAX_COMMENT_LENGTH)
    ) {
      return new Response(
        JSON.stringify({
          error: `The comment must be text of at most ${MAX_COMMENT_LENGTH} characters`,
        }),
        { status: 400, headers: { "Content-Type": "application/json" } },
      );
    }

    // The target status is resolved inside the caller's organization: neither
    // an ID nor a name can select another tenant's status type.
    let statusId: string;
    if (statusTypeId) {
      const own = await prisma.statusType.findFirst({
        where: { statustypeid: statusTypeId, organizationId: orgId },
        select: { statustypeid: true },
      });
      if (!own) {
        return new Response(
          JSON.stringify({
            error: "Invalid status ID - status does not exist",
          }),
          { status: 400, headers: { "Content-Type": "application/json" } },
        );
      }
      statusId = own.statustypeid;
    } else {
      const found = await prisma.statusType.findFirst({
        where: {
          statustypename: { equals: statusName, mode: "insensitive" },
          organizationId: orgId,
        },
        select: { statustypeid: true },
      });
      if (!found) {
        logger.warn("PUT /api/asset/updateStatus - Status not found", {
          statusName,
        });
        return new Response(
          JSON.stringify({ error: `Status '${statusName}' not found` }),
          { status: 404, headers: { "Content-Type": "application/json" } },
        );
      }
      statusId = found.statustypeid;
    }

    // Verify asset belongs to user's organization before updating
    const existingAsset = await prisma.asset.findFirst({
      where: { assetid: assetId, organizationId: orgId },
    });

    if (!existingAsset) {
      return new Response(JSON.stringify({ error: "Asset not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    // Atomic: re-read current status + validate transition + update inside transaction
    let updated;
    let previousStatusId: string | null = null;
    try {
      updated = await prisma.$transaction(async (tx) => {
        // Hold the asset, so two changes cannot both start from the same status
        await lockItem(tx, "asset", assetId, orgId);
        const current = await tx.asset.findUnique({
          where: { assetid: assetId },
          select: { statustypeid: true, change_date: true },
        });

        if (!current) throw new Error("ASSET_NOT_FOUND");

        if (!checkVersion(_expectedVersion, current.change_date)) {
          throw new Error("VERSION_CONFLICT");
        }

        if (
          !(await isStatusChangeAllowed(
            tx,
            orgId,
            current.statustypeid,
            statusId,
          ))
        ) {
          throw new Error("TRANSITION_NOT_ALLOWED");
        }
        previousStatusId = current.statustypeid;

        // Idempotent: if already at target status, return current
        if (current.statustypeid === statusId) {
          return tx.asset.findUnique({ where: { assetid: assetId } });
        }

        return tx.asset.update({
          where: { assetid: assetId },
          data: { statustypeid: statusId, change_date: new Date() },
        });
      });
    } catch (err) {
      if (err instanceof Error) {
        if (err.message === "ASSET_NOT_FOUND") {
          return new Response(JSON.stringify({ error: "Asset not found" }), {
            status: 404,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (err.message === "VERSION_CONFLICT") {
          return new Response(JSON.stringify({ error: CONFLICT_MESSAGE }), {
            status: 409,
            headers: { "Content-Type": "application/json" },
          });
        }
        if (err.message === "TRANSITION_NOT_ALLOWED") {
          return new Response(
            JSON.stringify({ error: TRANSITION_NOT_ALLOWED_MESSAGE }),
            { status: 400, headers: { "Content-Type": "application/json" } },
          );
        }
      }
      throw err;
    }

    const note = typeof comment === "string" ? comment.trim() : "";
    if (previousStatusId !== statusId || note) {
      const names = await prisma.statusType.findMany({
        where: {
          statustypeid: {
            in: [previousStatusId, statusId].filter((id) => id !== null),
          },
          organizationId: orgId,
        },
        select: { statustypeid: true, statustypename: true },
      });
      const nameOf = (id: string | null) =>
        names.find((s) => s.statustypeid === id)?.statustypename ?? null;
      await createAuditLogWithDiff({
        userId: user.id ?? null,
        action: AUDIT_ACTIONS.UPDATE,
        entity: AUDIT_ENTITIES.ASSET,
        entityId: assetId,
        before: { status: nameOf(previousStatusId) },
        after: { status: nameOf(statusId) },
        details: note ? { comment: note } : undefined,
      });
    }

    triggerWebhook(
      "asset.updated",
      { assetId, statusChanged: true, newStatus: statusId },
      orgId,
    ).catch(() => {});
    notifyIntegrations("asset.updated", {
      assetName: updated.assetname,
      assetTag: updated.assettag,
    }).catch(logCatchError("Integration notification failed"));

    await invalidateCacheByPrefix("assets_all").catch(() => {});
    await invalidateCacheByPrefix("asset_status_distribution").catch(() => {});

    const duration = Date.now() - startTime;
    logger.apiResponse("PUT", "/api/asset/updateStatus", 200, duration, {
      assetId,
      statusId,
    });

    return new Response(JSON.stringify(updated), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    const duration = Date.now() - startTime;
    logger.apiError("PUT", "/api/asset/updateStatus", error, { duration });

    // Only fixed messages leave the server; the details are logged above.
    let errorMessage = "Failed to update status";
    let statusCode = 500;

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      if (error.code === "P2025") {
        errorMessage = "Asset not found";
        statusCode = 404;
      } else if (error.code === "P2003") {
        errorMessage = "Invalid status ID - status does not exist";
        statusCode = 400;
      }
    }

    return new Response(JSON.stringify({ error: errorMessage }), {
      status: statusCode,
      headers: { "Content-Type": "application/json" },
    });
  }
}

export const dynamic = "force-dynamic";
