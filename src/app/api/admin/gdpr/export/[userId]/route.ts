import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireApiAdmin } from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, createAuditLog } from "@/lib/audit-log";
import { getOrganizationContext } from "@/lib/organization-context";
import { collectPersonalData } from "@/lib/personal-data-export";

interface RouteParams {
  params: Promise<{ userId: string }>;
}

/**
 * GET /api/admin/gdpr/export/[userId]
 * Export all data associated with a user (GDPR data subject access request).
 * Returns a JSON file download.
 */
export async function GET(req: Request, { params }: RouteParams) {
  try {
    const admin = await requireApiAdmin();
    const { userId } = await params;

    // Verify the user exists
    const user = await prisma.user.findUnique({
      where: { userid: userId },
      select: {
        userid: true,
        username: true,
        firstname: true,
        lastname: true,
        email: true,
        lan: true,
        image: true,
        authProvider: true,
        externalId: true,
        ldapDN: true,
        scimProviderId: true,
        isActive: true,
        accessExpiresAt: true,
        isadmin: true,
        canrequest: true,
        organizationId: true,
        departmentId: true,
        creation_date: true,
        change_date: true,
      },
    });

    if (!user) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Verify target user belongs to admin's organization
    const orgContext = await getOrganizationContext();
    const orgId = orgContext?.organization?.id;
    if ((orgId ?? null) !== (user.organizationId ?? null)) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const exportData = {
      exportedAt: new Date().toISOString(),
      dataSubject: user,
      ...(await collectPersonalData({
        userId,
        organizationId: orgId ?? null,
        email: user.email,
        firstname: user.firstname,
        lastname: user.lastname,
        username: user.username,
      })),
    };

    const jsonString = JSON.stringify(exportData, null, 2);

    await createAuditLog({
      userId: admin.id ?? null,
      action: AUDIT_ACTIONS.EXPORT,
      entity: AUDIT_ENTITIES.GDPR,
      entityId: userId,
      details: { targetUserId: userId },
    });

    return new NextResponse(jsonString, {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Content-Disposition": `attachment; filename="gdpr-export-${userId}.json"`,
      },
    });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/admin/gdpr/export/[userId] error", { error });
    return NextResponse.json(
      { error: "Failed to export user data" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
