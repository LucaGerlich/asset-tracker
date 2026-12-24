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
import { checkInAsset } from "@/lib/asset-assignment";
import { notifyAssetHandOver } from "@/lib/notifications";
import { notifyEvent } from "@/lib/email";
import { logHandOver } from "@/lib/hand-over-audit";

export async function DELETE(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);
    const data = validateBody(assetAssignmentSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const { assetId, userId } = data;

    const orgId = admin.organizationId ?? null;

    // The asset must belong to the admin's organization.
    const asset = await prisma.asset.findFirst({
      where: { assetid: assetId, organizationId: orgId },
      select: { assetid: true },
    });
    if (!asset) {
      return new Response(JSON.stringify({ error: "Asset not found" }), {
        status: 404,
      });
    }

    const outcome = await prisma.$transaction((tx) =>
      checkInAsset(tx, {
        assetId: asset.assetid,
        organizationId: orgId,
        userId,
      }),
    );
    if (outcome.ok === false) {
      return new Response(JSON.stringify({ error: outcome.message }), {
        status: 404,
      });
    }

    await invalidateCacheByPrefix("user_assets_all").catch(() => {});
    // The asset's status changed too; assets_all caches the asset rows.
    await invalidateCacheByPrefix("assets_all").catch(() => {});

    if (outcome.removedAssignments > 0) {
      await logHandOver({
        action: "UNASSIGN",
        entity: "asset",
        entityId: asset.assetid,
        actorId: admin.id,
        organizationId: orgId,
        userId,
      });
      await notifyEvent("asset unassignment", () =>
        notifyAssetHandOver({
          kind: "unassigned",
          assetId,
          userId,
          actorId: admin.id as string,
          organizationId: orgId,
        }),
      );
    }

    return new Response(
      JSON.stringify({
        message: "Asset unassigned successfully",
        asset: { count: outcome.removedAssignments },
      }),
      {
        status: 200,
      },
    );
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error unassigning asset", { error });
    return new Response(JSON.stringify({ error: "Error unassigning asset" }), {
      status: 500,
    });
  }
}
