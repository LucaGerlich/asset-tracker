import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import {
  demotionFailureResponse,
  guardedAdminDemotion,
} from "@/lib/admin-demotion";
import { userPermissionsSchema } from "@/lib/validation";

// PATCH /api/admin/users/[id]/permissions
export async function PATCH(
  req,
  { params }: { params: Promise<{ id: string }> },
) {
  const startTime = Date.now();

  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAdmin();
    await requireWritableOrg(user);
    const { id } = await params;
    const parsed = userPermissionsSchema.safeParse((await req.json()) ?? {});
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0].message },
        { status: 400 },
      );
    }
    const { isadmin, canrequest } = parsed.data;

    if (!id) {
      logger.warn("PATCH /api/admin/users/[id]/permissions - Missing user ID");
      return NextResponse.json(
        { error: "User ID is required" },
        { status: 400 },
      );
    }

    const updateData: {
      isadmin?: boolean;
      canrequest?: boolean;
      change_date?: Date;
    } = {};
    if (isadmin !== undefined) {
      updateData.isadmin = isadmin;
    }
    if (canrequest !== undefined) {
      updateData.canrequest = canrequest;
    }

    if (Object.keys(updateData).length === 0) {
      logger.warn(
        "PATCH /api/admin/users/[id]/permissions - No permissions provided",
        {
          userId: id,
        },
      );
      return NextResponse.json(
        {
          error:
            "At least one permission field (isadmin or canrequest) is required",
        },
        { status: 400 },
      );
    }

    updateData.change_date = new Date();

    logger.info("Updating user permissions", {
      userId: id,
      permissions: updateData,
      type: "permission_update",
    });

    // Verify target user belongs to admin's organization
    const orgContext = await getOrganizationContext();
    const orgId = orgContext?.organization?.id;
    const targetUser = await prisma.user.findFirst({
      where: scopeToOrganization({ userid: id }, orgId),
      select: { userid: true },
    });
    if (!targetUser) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    const applyUpdate = (db: Pick<typeof prisma, "user">) =>
      db.user.update({
        where: { userid: id },
        data: updateData,
        select: {
          userid: true,
          username: true,
          firstname: true,
          lastname: true,
          email: true,
          isadmin: true,
          canrequest: true,
        },
      });

    let updatedUser: Awaited<ReturnType<typeof applyUpdate>>;
    if (updateData.isadmin === false) {
      // Check and write share one Serializable transaction, so two admins
      // demoting each other at once cannot both pass the last-admin check.
      const outcome = await guardedAdminDemotion(
        { callerId: user.id, targetUserIds: [id], organizationId: orgId },
        applyUpdate,
      );
      if (outcome.status !== "ok") return demotionFailureResponse(outcome);
      updatedUser = outcome.result;
    } else {
      updatedUser = await applyUpdate(prisma);
    }

    await createAuditLog({
      userId: user.id ?? null,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.USER,
      entityId: id,
      details: {
        type: "permission_update",
        changes: {
          ...(updateData.isadmin !== undefined && {
            isadmin: updateData.isadmin,
          }),
          ...(updateData.canrequest !== undefined && {
            canrequest: updateData.canrequest,
          }),
        },
      },
    });

    const duration = Date.now() - startTime;
    logger.apiResponse(
      "PATCH",
      `/api/admin/users/${id}/permissions`,
      200,
      duration,
      {
        userId: id,
      },
    );

    return NextResponse.json(updatedUser, { status: 200 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    const duration = Date.now() - startTime;
    logger.apiError("PATCH", "/api/admin/users/[id]/permissions", error, {
      duration,
    });

    if (error.code === "P2025") {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    return NextResponse.json(
      { error: "Failed to update user permissions" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
