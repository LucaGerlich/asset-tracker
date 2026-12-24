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
import { logger } from "@/lib/logger";
import { validateBody, licenceAssignSchema } from "@/lib/validation";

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

    // The target user must also belong to the caller's organization.
    const targetUser = await prisma.user.findFirst({
      where: { userid: userId, organizationId: orgId ?? null },
      select: { userid: true },
    });
    if (!targetUser) {
      return new Response(JSON.stringify({ error: "User not found" }), {
        status: 404,
      });
    }

    const updated = await prisma.licence.update({
      where: scopeToOrganization({ licenceid: licence.licenceid }, orgId),
      data: { licenceduserid: targetUser.userid, change_date: new Date() },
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
    logger.error("POST /api/licence/assign error", { error: e });
    return new Response(JSON.stringify({ error: "Failed to assign licence" }), {
      status: 500,
    });
  }
}
