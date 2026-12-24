import { type NextRequest, NextResponse } from "next/server";
import prisma from "../../../../lib/prisma";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { accessoryAssignmentSchema, validateBody } from "@/lib/validation";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { closeHeldRequests } from "@/lib/request-items";
import { logHandOver } from "@/lib/hand-over-audit";

// Body: { userId, accessorieId }
export async function DELETE(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);
    const data = validateBody(accessoryAssignmentSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const { userId, accessorieId } = data;
    const orgId = admin.organizationId ?? null;
    // The accessory must belong to the admin's organization.
    const accessory = await prisma.accessories.findFirst({
      where: {
        accessorieid: accessorieId,
        organizationId: orgId,
      },
      select: { accessorieid: true },
    });
    if (!accessory) {
      return new Response(JSON.stringify({ error: "Accessory not found" }), {
        status: 404,
      });
    }
    const result = await prisma.$transaction(async (tx) => {
      const removed = await tx.userAccessoires.deleteMany({
        where: {
          userid: userId,
          accessorieid: accessory.accessorieid,
          accessories: { organizationId: orgId },
        },
      });
      await closeHeldRequests(tx, {
        entityType: "accessory",
        entityId: accessory.accessorieid,
        userId,
      });
      return removed;
    });
    await invalidateCacheByPrefix("user_accessoires_all").catch(() => {});

    if (result.count > 0) {
      await logHandOver({
        action: "UNASSIGN",
        entity: "accessory",
        entityId: accessory.accessorieid,
        actorId: admin.id,
        organizationId: orgId,
        userId,
      });
    }

    return new Response(
      JSON.stringify({ message: "Accessory unassigned", result }),
      { status: 200 },
    );
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    logger.error("DELETE /api/userAccessoires/unassign error", { error: e });
    return new Response(
      JSON.stringify({ error: "Failed to unassign accessory" }),
      { status: 500 },
    );
  }
}
