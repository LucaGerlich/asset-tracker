import type { NextRequest } from "next/server";
import prisma from "../../../../lib/prisma";
import {
  requirePermission,
  requireNotDemoMode,
  requireWritableOrg,
  hasEffectivePermission,
} from "@/lib/api-auth";
import { presentLicenceRow } from "@/lib/licence-key";
import { apiErrorResponse } from "@/lib/errors";
import { invalidateCacheByPrefix } from "@/lib/cache";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { logger } from "@/lib/logger";
import {
  closeHeldRequests,
  holdsItem,
  takeBackItem,
} from "@/lib/request-items";

// Body: { licenceId, userId? }. With a userId that person's holding and seat
// end; without one the licence's assigned user is cleared.
export async function DELETE(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;
    const user = await requirePermission("license:assign");
    await requireWritableOrg(user);
    const orgCtx = await getOrganizationContext();
    const orgId = orgCtx?.organization?.id;
    const { licenceId, userId } = await req.json();
    if (userId !== undefined && typeof userId !== "string") {
      return new Response(
        JSON.stringify({ error: "userId must be a string" }),
        {
          status: 400,
        },
      );
    }
    if (!licenceId) {
      return new Response(JSON.stringify({ error: "licenceId is required" }), {
        status: 400,
      });
    }

    // Verify licence belongs to user's organization
    const licence = await prisma.licence.findFirst({
      where: scopeToOrganization({ licenceid: licenceId }, orgId),
      select: { licenceid: true, licenceduserid: true },
    });
    if (!licence) {
      return new Response(JSON.stringify({ error: "Licence not found" }), {
        status: 404,
      });
    }

    const updated = await prisma.$transaction(async (tx) => {
      const item = { entityType: "licence", entityId: licenceId };
      if (userId) {
        await takeBackItem(tx, {
          ...item,
          userId,
          organizationId: orgId ?? null,
        });
        return tx.licence.update({
          where: { licenceid: licenceId },
          data: { change_date: new Date() },
        });
      }
      const cleared = await tx.licence.update({
        where: { licenceid: licenceId },
        data: { licenceduserid: null, change_date: new Date() },
      });
      const holder = licence.licenceduserid;
      // A seat of the same person keeps their request open.
      if (holder && !(await holdsItem(tx, "licence", licenceId, holder))) {
        await closeHeldRequests(tx, { ...item, userId: holder });
      }
      return cleared;
    });

    await invalidateCacheByPrefix("licences_all").catch(() => {});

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
    logger.error("DELETE /api/licence/unassign error", { error: e });
    return new Response(
      JSON.stringify({ error: "Failed to unassign licence" }),
      { status: 500 },
    );
  }
}
