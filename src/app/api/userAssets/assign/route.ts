import type { NextRequest } from "next/server";
import prisma from "../../../../lib/prisma";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { invalidateCacheByPrefix } from "@/lib/cache";
import {
  checkInAsset,
  checkOutAsset,
  refusalStatus,
} from "@/lib/asset-assignment";

export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);
    const { assetId, userId } = await req.json();

    if (!assetId || !userId) {
      return new Response(
        JSON.stringify({ error: "Asset ID and User ID are required" }),
        {
          status: 400,
        },
      );
    }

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
        assetId,
        organizationId: orgId,
        actorId: admin.id as string,
        target: { type: "user", userId } as const,
      };
      let outcome = await checkOutAsset(tx, checkOutInput);

      // Assigning is also how an asset moves to another user: release the
      // current holder first, then hand it out again in the same transaction.
      if (
        outcome.ok === false &&
        outcome.reason === "already_assigned" &&
        (await checkInAsset(tx, { assetId, organizationId: orgId })).ok
      ) {
        outcome = await checkOutAsset(tx, checkOutInput);
      }
      return outcome;
    });

    if (result.ok === false) {
      return new Response(JSON.stringify({ error: result.message }), {
        status: refusalStatus(result.reason),
      });
    }

    await invalidateCacheByPrefix("user_assets_all").catch(() => {});
    // The asset's status changed too; assets_all caches the asset rows.
    await invalidateCacheByPrefix("assets_all").catch(() => {});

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
