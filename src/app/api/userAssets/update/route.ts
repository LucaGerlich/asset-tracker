import type { NextRequest } from "next/server";
import prisma from "../../../../lib/prisma";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { checkRecipient } from "@/lib/item-recipient";
import { REFUSAL_MESSAGES, refusalStatus } from "@/lib/asset-assignment";
import {
  closeLostRequests,
  isRequestRefusal,
  refuse,
} from "@/lib/request-items";
import { logger } from "@/lib/logger";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { logHandOver } from "@/lib/hand-over-audit";

export async function PUT(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);
    const { userAssetsId, userId } = (await req.json()) ?? {};

    if (!userAssetsId || !userId) {
      logger.error("Missing userAssetsId or userId", {
        error: { userAssetsId, userId },
      });
      return new Response(
        JSON.stringify({ error: "UserAssets ID and User ID are required" }),
        {
          status: 400,
        },
      );
    }

    // The assignment (through its asset) and the new holder must both belong to
    // the admin's organization. A caller without an organization owns neither;
    // never widen the lookups to every organization.
    const orgId = admin.organizationId;
    if (
      !orgId ||
      typeof userAssetsId !== "string" ||
      typeof userId !== "string"
    ) {
      return new Response(JSON.stringify({ error: "UserAsset not found" }), {
        status: 404,
      });
    }

    const [assignment, newHolder] = await Promise.all([
      prisma.userAssets.findFirst({
        where: { userassetsid: userAssetsId, asset: { organizationId: orgId } },
        select: { userassetsid: true, assetid: true, userid: true },
      }),
      prisma.user.findFirst({
        where: { userid: userId, organizationId: orgId },
        select: { userid: true },
      }),
    ]);
    if (!assignment || !newHolder) {
      return new Response(JSON.stringify({ error: "UserAsset not found" }), {
        status: 404,
      });
    }

    const updatedUserAsset = await prisma.$transaction(async (tx) => {
      const refusal = await checkRecipient(tx, userId, orgId);
      if (refusal) {
        throw refuse(refusalStatus(refusal), REFUSAL_MESSAGES[refusal]);
      }
      const saved = await tx.userAssets.update({
        where: { userassetsid: userAssetsId },
        data: { userid: userId, change_date: new Date() },
      });
      await closeLostRequests(tx, "asset", assignment.assetid);
      return saved;
    });

    await invalidateCacheByPrefix("user_assets_all").catch(() => {});

    if (assignment.userid !== newHolder.userid) {
      const handOver = {
        entity: "asset",
        entityId: assignment.assetid,
        actorId: admin.id,
        organizationId: orgId,
      } as const;
      await logHandOver({
        ...handOver,
        action: "UNASSIGN",
        userId: assignment.userid,
      });
      await logHandOver({
        ...handOver,
        action: "ASSIGN",
        userId: newHolder.userid,
      });
    }

    return new Response(
      JSON.stringify({
        message: "UserAsset updated successfully",
        userAsset: updatedUserAsset,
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
    logger.error("Error updating UserAsset", { error });
    return new Response(JSON.stringify({ error: "Error updating UserAsset" }), {
      status: 500,
    });
  }
}
