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
import { validateBody, licenceUnassignSchema } from "@/lib/validation";
import { logHandOver } from "@/lib/hand-over-audit";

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
    const data = validateBody(licenceUnassignSchema, await req.json());
    if (data instanceof NextResponse) return data;
    const { licenceId, userId } = data;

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

    // Whom the licence is taken from, if anybody had it.
    let takenFrom: string | null = null;
    const updated = await prisma.$transaction(async (tx) => {
      const item = { entityType: "licence", entityId: licence.licenceid };
      const where = scopeToOrganization(
        { licenceid: licence.licenceid },
        orgId,
      );
      if (userId) {
        if (await holdsItem(tx, "licence", licence.licenceid, userId)) {
          takenFrom = userId;
        }
        await takeBackItem(tx, {
          ...item,
          userId,
          organizationId: orgId ?? null,
        });
        return tx.licence.update({ where, data: { change_date: new Date() } });
      }
      const cleared = await tx.licence.update({
        where,
        data: { licenceduserid: null, change_date: new Date() },
      });
      const holder = licence.licenceduserid;
      takenFrom = holder;
      // A seat of the same person keeps their request open.
      if (
        holder &&
        !(await holdsItem(tx, "licence", licence.licenceid, holder))
      ) {
        await closeHeldRequests(tx, { ...item, userId: holder });
      }
      return cleared;
    });

    await invalidateCacheByPrefix("licences_all").catch(() => {});

    if (takenFrom) {
      await logHandOver({
        action: "UNASSIGN",
        entity: "license",
        entityId: licence.licenceid,
        actorId: user.id,
        organizationId: orgId,
        userId: takenFrom,
      });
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
    logger.error("DELETE /api/licence/unassign error", { error: e });
    return new Response(
      JSON.stringify({ error: "Failed to unassign licence" }),
      { status: 500 },
    );
  }
}
