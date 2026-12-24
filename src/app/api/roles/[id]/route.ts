import { NextRequest, NextResponse } from "next/server";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireSuperAdmin,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import prisma from "@/lib/prisma";
import { updateRoleSchema } from "@/lib/validation-organization";
import { PERMISSIONS, withoutRetiredPermissions } from "@/lib/rbac";
import { createAuditLog, AUDIT_ACTIONS } from "@/lib/audit-log";
import { z } from "zod";
import { logger } from "@/lib/logger";

interface RouteParams {
  params: Promise<{ id: string }>;
}

/**
 * Whether a role is off limits for changes by this admin: it belongs to
 * another org, or it is a global role the admin's org does not own. Global
 * system roles are not foreign; they are rejected separately with a 400.
 */
function isForeignRole(
  role: { organizationId: string | null; isSystem: boolean },
  user: { organizationId?: string },
): boolean {
  if (role.organizationId === null && role.isSystem) return false;
  return role.organizationId !== (user.organizationId ?? null);
}

export async function GET(req: NextRequest, { params }: RouteParams) {
  try {
    const { id } = await params;
    const user = await requireApiAdmin();

    // A global role is assigned to users of every tenant: list only the
    // members of the caller's org. A caller without an org sees none.
    const memberScope = user.organizationId
      ? { user: { organizationId: user.organizationId } }
      : { userId: { in: [] } };

    const role = await prisma.role.findUnique({
      where: { id },
      include: {
        organization: {
          select: { id: true, name: true },
        },
        userRoles: {
          where: memberScope,
          include: {
            user: {
              select: {
                userid: true,
                firstname: true,
                lastname: true,
                email: true,
              },
            },
          },
        },
      },
    });

    if (!role) {
      return NextResponse.json({ error: "Role not found" }, { status: 404 });
    }

    // Verify role belongs to admin's org (system roles are readable by all)
    if (role.organizationId && role.organizationId !== user.organizationId) {
      return NextResponse.json({ error: "Role not found" }, { status: 404 });
    }

    return NextResponse.json(role);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error fetching role", { error });
    return NextResponse.json(
      { error: "Failed to fetch role" },
      { status: 500 },
    );
  }
}

export async function PUT(req: NextRequest, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const { id } = await params;
    const user = await requireApiAdmin();
    await requireWritableOrg(user);

    const existingRole = await prisma.role.findUnique({
      where: { id },
    });

    if (!existingRole) {
      return NextResponse.json({ error: "Role not found" }, { status: 404 });
    }

    // Verify role belongs to admin's org
    if (isForeignRole(existingRole, user)) {
      return NextResponse.json({ error: "Role not found" }, { status: 404 });
    }

    if (existingRole.isSystem) {
      return NextResponse.json(
        { error: "System roles cannot be modified" },
        { status: 400 },
      );
    }

    // A global custom role may be held by users of every tenant, so only a
    // platform super-admin may rewrite it.
    if (existingRole.organizationId === null) await requireSuperAdmin();

    const body = await req.json();
    const validated = updateRoleSchema.parse(body);

    if (validated.permissions) {
      validated.permissions = withoutRetiredPermissions(validated.permissions);
      const validPermissions = Object.keys(PERMISSIONS);
      const invalidPerms = validated.permissions.filter(
        (p) => !validPermissions.includes(p),
      );
      if (invalidPerms.length > 0) {
        return NextResponse.json(
          {
            error: `Invalid permissions: ${invalidPerms.join(", ")}`,
            validPermissions,
          },
          { status: 400 },
        );
      }
    }

    // Check for duplicate name within organization if name is being changed
    if (validated.name && validated.name !== existingRole.name) {
      const duplicateRole = await prisma.role.findFirst({
        where: {
          name: validated.name,
          organizationId: existingRole.organizationId,
          NOT: { id },
        },
      });

      if (duplicateRole) {
        return NextResponse.json(
          { error: "Role with this name already exists" },
          { status: 400 },
        );
      }
    }

    const role = await prisma.role.update({
      where: { id },
      data: {
        ...validated,
        updatedAt: new Date(),
      },
    });

    await createAuditLog({
      userId: user.id!,
      action: AUDIT_ACTIONS.UPDATE,
      entity: "Role",
      entityId: role.id,
      details: validated as Record<string, unknown>,
    });

    return NextResponse.json(role);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues }, { status: 400 });
    }
    logger.error("Error updating role", { error });
    return NextResponse.json(
      { error: "Failed to update role" },
      { status: 500 },
    );
  }
}

export async function DELETE(req: NextRequest, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const { id } = await params;
    const user = await requireApiAdmin();
    await requireWritableOrg(user);

    const role = await prisma.role.findUnique({
      where: { id },
      include: {
        _count: {
          select: { userRoles: true },
        },
      },
    });

    if (!role) {
      return NextResponse.json({ error: "Role not found" }, { status: 404 });
    }

    // Verify role belongs to admin's org
    if (isForeignRole(role, user)) {
      return NextResponse.json({ error: "Role not found" }, { status: 404 });
    }

    if (role.isSystem) {
      return NextResponse.json(
        { error: "System roles cannot be deleted" },
        { status: 400 },
      );
    }

    // A global custom role may be held by users of every tenant, so only a
    // platform super-admin may delete it.
    if (role.organizationId === null) await requireSuperAdmin();

    if (role._count.userRoles > 0) {
      return NextResponse.json(
        {
          error:
            "Cannot delete role with assigned users. Please reassign users first.",
          userCount: role._count.userRoles,
        },
        { status: 400 },
      );
    }

    await prisma.role.delete({
      where: { id },
    });

    await createAuditLog({
      userId: user.id!,
      action: AUDIT_ACTIONS.DELETE,
      entity: "Role",
      entityId: id,
      details: { name: role.name },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error deleting role", { error });
    return NextResponse.json(
      { error: "Failed to delete role" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
