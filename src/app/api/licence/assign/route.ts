import { type NextRequest, NextResponse } from "next/server";
import prisma from "../../../../lib/prisma";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
  hasEffectivePermission,
} from "@/lib/api-auth";
import { presentLicenceRow } from "@/lib/licence-key";
import { apiErrorResponse } from "@/lib/errors";
import { triggerWebhook } from "@/lib/webhooks";
import { invalidateCacheByPrefix } from "@/lib/cache";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { checkRecipient } from "@/lib/item-recipient";
import { REFUSAL_MESSAGES, refusalStatus } from "@/lib/asset-assignment";
import {
  closeLostRequests,
  isRequestRefusal,
  refuse,
} from "@/lib/request-items";
import { lockItem } from "@/lib/item-lock";
import { NO_FREE_SEAT_MESSAGE, holderExceedsSeats } from "@/lib/licence-seats";
import { logger } from "@/lib/logger";
import { validateBody, licenceAssignSchema } from "@/lib/validation";
import { logHandOver } from "@/lib/hand-over-audit";

// POST /api/licence/assign
// Body: { licenceId, userId }
export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requirePermission("license:assign");
    await requireWritableOrg(user);
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;
    const data = validateBody(licenceAssignSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const { licenceId, userId } = data;

    // Verify licence belongs to user's organization
    const licence = await prisma.licence.findFirst({
      where: scopeToOrganization({ licenceid: licenceId }, orgId),
      select: { licenceid: true },
    });
    if (!licence) {
      return new Response(JSON.stringify({ error: "Licence not found" }), {
        status: 404,
      });
    }

    // Every seat writer locks the licence row first, see /api/licence/seats.
    let previousHolderId: string | null = null;
    const updated = await prisma.$transaction(async (tx) => {
      const where = scopeToOrganization(
        { licenceid: licence.licenceid },
        orgId,
      );
      const current = (await lockItem(
        tx,
        "licence",
        licence.licenceid,
        orgId ?? null,
      ))
        ? await tx.licence.findFirst({ where })
        : null;
      if (!current) throw refuse(404, "Licence not found");

      const refusal = await checkRecipient(tx, userId, orgId ?? null);
      if (refusal === "foreign_user") throw refuse(404, "User not found");
      if (refusal) {
        throw refuse(refusalStatus(refusal), REFUSAL_MESSAGES[refusal]);
      }
      if (await holderExceedsSeats(tx, current, userId)) {
        throw refuse(409, NO_FREE_SEAT_MESSAGE);
      }
      previousHolderId = current.licenceduserid;
      const saved = await tx.licence.update({
        where,
        data: { licenceduserid: userId, change_date: new Date() },
      });
      // The person this one replaces no longer has the licence on request.
      await closeLostRequests(tx, "licence", licence.licenceid);
      return saved;
    });

    triggerWebhook(
      "license.assigned",
      {
        licenceId,
        userId,
        licenceKey: updated.licencekey ? "***" : null,
      },
      updated.organizationId,
    ).catch(() => {});

    await invalidateCacheByPrefix("licences_all").catch(() => {});

    if (previousHolderId !== userId) {
      const handOver = {
        entity: "license",
        entityId: licence.licenceid,
        actorId: user.id,
        organizationId: orgId,
      } as const;
      if (previousHolderId) {
        await logHandOver({
          ...handOver,
          action: "UNASSIGN",
          userId: previousHolderId,
        });
      }
      await logHandOver({ ...handOver, action: "ASSIGN", userId });
    }

    return new Response(
      JSON.stringify(
        presentLicenceRow(
          updated,
          await hasEffectivePermission(user, "license:edit"),
        ),
      ),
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
    logger.error("POST /api/licence/assign error", { error: e });
    return new Response(JSON.stringify({ error: "Failed to assign licence" }), {
      status: 500,
    });
  }
}
