import { type NextRequest, NextResponse } from "next/server";
import prisma from "../../../../lib/prisma";
import { Prisma } from "@prisma/client";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { checkRecipient } from "@/lib/item-recipient";
import { REFUSAL_MESSAGES, refusalStatus } from "@/lib/asset-assignment";
import { isRequestRefusal, refuse } from "@/lib/request-items";
import { lockItem } from "@/lib/item-lock";
import { logger } from "@/lib/logger";
import { accessoryAssignmentSchema, validateBody } from "@/lib/validation";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { logHandOver } from "@/lib/hand-over-audit";

// POST /api/userAccessoires/assign
// Body: { userId, accessorieId }
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const admin = await requireApiAdmin();
    await requireWritableOrg(admin);
    const data = validateBody(accessoryAssignmentSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const { userId, accessorieId } = data;
    const orgId = admin.organizationId ?? null;
    // Wrap check + create in a transaction to prevent duplicate assignments
    const { record, idempotent } = await prisma.$transaction(async (tx) => {
      // The lock makes parallel assignments wait, so only one of them creates
      // the row. It also checks that the accessory is the organization's.
      if (!(await lockItem(tx, "accessory", accessorieId, orgId))) {
        throw new Error("ACCESSORY_NOT_FOUND");
      }
      const refusal = await checkRecipient(tx, userId, orgId);
      if (refusal === "foreign_user") throw new Error("USER_NOT_FOUND");
      if (refusal) {
        throw refuse(refusalStatus(refusal), REFUSAL_MESSAGES[refusal]);
      }

      const exists = await tx.userAccessoires.findFirst({
        where: {
          userid: userId,
          accessorieid: accessorieId,
        },
      });

      // Idempotent: if already assigned to the same user, return as-is
      if (exists) {
        return { record: exists, idempotent: true };
      }

      const created = await tx.userAccessoires.create({
        data: {
          userid: userId,
          accessorieid: accessorieId,
          creation_date: new Date(),
        } as Prisma.userAccessoiresUncheckedCreateInput,
      });

      return { record: created, idempotent: false };
    });

    await invalidateCacheByPrefix("user_accessoires_all").catch(() => {});

    if (!idempotent) {
      await logHandOver({
        action: "ASSIGN",
        entity: "accessory",
        entityId: accessorieId,
        actorId: admin.id,
        organizationId: orgId,
        userId,
      });
    }

    return new Response(
      JSON.stringify({
        message: idempotent
          ? "Accessory already assigned to this user"
          : "Accessory assigned",
        userAccessoire: record,
      }),
      { status: 200 },
    );
  } catch (e) {
    const denied = apiErrorResponse(e);
    if (denied) return denied;
    if (isRequestRefusal(e)) {
      return new Response(JSON.stringify({ error: e.message }), {
        status: e.status,
      });
    }
    logger.error("POST /api/userAccessoires/assign error", { error: e });
    if (
      e instanceof Error &&
      (e.message === "ACCESSORY_NOT_FOUND" || e.message === "USER_NOT_FOUND")
    ) {
      return new Response(
        JSON.stringify({ error: "Accessory or user not found" }),
        { status: 404 },
      );
    }
    return new Response(
      JSON.stringify({ error: "Failed to assign accessory" }),
      { status: 500 },
    );
  }
}
