import { type NextRequest, NextResponse } from "next/server";
import prisma from "../../../../lib/prisma";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { assetAssignmentSchema, validateBody } from "@/lib/validation";
import { invalidateCacheByPrefix } from "@/lib/cache";
import {
  checkInAsset,
  checkOutAsset,
  refusalStatus,
} from "@/lib/asset-assignment";
import { isRequestRefusal, refuse } from "@/lib/request-items";
import { notifyAssetHandOver } from "@/lib/notifications";
import { notifyEvent } from "@/lib/email";
import { logHandOver } from "@/lib/hand-over-audit";

export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);
    const data = validateBody(assetAssignmentSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const { assetId, userId } = data;

    const orgId = admin.organizationId ?? null;

    const result = await prisma.$transaction(async (tx) => {
      // Both the asset and the target user must belong to the admin's org.
      const asset = await tx.asset.findFirst({
        where: { assetid: assetId, organizationId: orgId },
        select: { assetid: true },
      });
      if (!asset) {
        throw new Error("ASSET_NOT_FOUND");
      }
      const targetUser = await tx.user.findFirst({
        where: { userid: userId, organizationId: orgId },
        select: { userid: true },
      });
      if (!targetUser) {
        throw new Error("USER_NOT_FOUND");
      }

      const checkOutInput = {
        assetId: asset.assetid,
        organizationId: orgId,
        actorId: admin.id as string,
        target: { type: "user", userId: targetUser.userid } as const,
      };
      let outcome = await checkOutAsset(tx, checkOutInput);
      let previousHolderId: string | null = null;

      // Assigning is also how an asset moves to another user: release the
      // current holder first, then hand it out again in the same transaction.
      if (outcome.ok === false && outcome.reason === "already_assigned") {
        const holder = await tx.userAssets.findFirst({
          where: { assetid: asset.assetid },
          select: { userid: true },
        });
        previousHolderId = holder?.userid ?? null;
      }
      if (
        outcome.ok === false &&
        outcome.reason === "already_assigned" &&
        (
          await checkInAsset(tx, {
            assetId: asset.assetid,
            organizationId: orgId,
          })
        ).ok
      ) {
        outcome = await checkOutAsset(tx, checkOutInput);
        // The release above is already written: refuse by throwing so the
        // whole transaction rolls back and the current holder keeps the asset.
        if (outcome.ok === false) {
          throw refuse(refusalStatus(outcome.reason), outcome.message);
        }
      }
      return {
        ...outcome,
        previousHolderId: outcome.ok ? previousHolderId : null,
      };
    });

    if (result.ok === false) {
      return new Response(JSON.stringify({ error: result.message }), {
        status: refusalStatus(result.reason),
      });
    }

    await invalidateCacheByPrefix("user_assets_all").catch(() => {});
    // The asset's status changed too; assets_all caches the asset rows.
    await invalidateCacheByPrefix("assets_all").catch(() => {});

    if (!result.idempotent) {
      const handOver = {
        entity: "asset",
        entityId: assetId,
        actorId: admin.id,
        organizationId: orgId,
      } as const;
      if (result.previousHolderId && result.previousHolderId !== userId) {
        await logHandOver({
          ...handOver,
          action: "UNASSIGN",
          userId: result.previousHolderId,
        });
      }
      await logHandOver({ ...handOver, action: "ASSIGN", userId });
      if (result.previousHolderId && result.previousHolderId !== userId) {
        const previousHolderId = result.previousHolderId;
        await notifyEvent("asset unassignment", () =>
          notifyAssetHandOver({
            kind: "unassigned",
            assetId,
            userId: previousHolderId,
            actorId: admin.id as string,
            organizationId: orgId,
          }),
        );
      }
      await notifyEvent("asset assignment", () =>
        notifyAssetHandOver({
          kind: "assigned",
          assetId,
          userId,
          actorId: admin.id as string,
          organizationId: orgId,
        }),
      );
    }

    return new Response(
      JSON.stringify({
        message: result.idempotent
          ? "Asset already assigned to this user"
          : "Asset assigned successfully",
        userAsset: result.assignment,
      }),
      {
        status: 200,
      },
    );
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (isRequestRefusal(error)) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: error.status,
      });
    }
    logger.error("Error assigning asset", { error });
    if (
      error instanceof Error &&
      (error.message === "ASSET_NOT_FOUND" ||
        error.message === "USER_NOT_FOUND")
    ) {
      return new Response(
        JSON.stringify({ error: "Asset or user not found" }),
        { status: 404 },
      );
    }
    return new Response(JSON.stringify({ error: "Error assigning asset" }), {
      status: 500,
    });
  }
}
