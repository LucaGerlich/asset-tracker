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
import { triggerWebhook } from "@/lib/webhooks";
import { invalidateCacheByPrefix } from "@/lib/cache";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { checkRecipient } from "@/lib/item-recipient";
import { REFUSAL_MESSAGES, refusalStatus } from "@/lib/asset-assignment";
import { isRequestRefusal, refuse } from "@/lib/request-items";
import { logger } from "@/lib/logger";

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
    const { licenceId, userId } = await req.json();
    if (!licenceId || !userId) {
      return new Response(
        JSON.stringify({ error: "licenceId and userId are required" }),
        { status: 400 },
      );
    }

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

    const updated = await prisma.$transaction(async (tx) => {
      const refusal = await checkRecipient(tx, userId, orgId ?? null);
      if (refusal === "foreign_user") throw refuse(404, "User not found");
      if (refusal) {
        throw refuse(refusalStatus(refusal), REFUSAL_MESSAGES[refusal]);
      }
      return tx.licence.update({
        where: { licenceid: licenceId },
        data: { licenceduserid: userId, change_date: new Date() },
      });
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
