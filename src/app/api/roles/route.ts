import { NextRequest, NextResponse } from "next/server";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireSuperAdmin,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import prisma from "@/lib/prisma";
import { roleSchema } from "@/lib/validation-organization";
import {
  PERMISSIONS,
  getAllPermissions,
  withoutRetiredPermissions,
} from "@/lib/rbac";
import { createAuditLog, AUDIT_ACTIONS } from "@/lib/audit-log";
import { z } from "zod";
import {
  parsePaginationParams,
  buildPrismaArgs,
  buildPaginatedResponse,
} from "@/lib/pagination";
import { logger } from "@/lib/logger";

const ROLE_SORT_FIELDS = ["name", "createdAt"];

export async function GET(req: NextRequest) {
  try {
    const user = await requireApiAdmin();

    const searchParams = req.nextUrl.searchParams;

    // Own org's roles plus global (system) roles. An admin without an org
    // sees global roles only, never another org's roles.
    const where: Record<string, unknown> = user.organizationId
      ? {
          OR: [
            { organizationId: user.organizationId },
            { organizationId: null }, // System roles
          ],
        }
      : { organizationId: null };

    const include = {
      organization: {
        select: { id: true, name: true },
      },
      _count: {
        select: { userRoles: true },
      },
    };

    // If no `page` param, return all results for backward compatibility
    if (!searchParams.has("page")) {
      const roles = await prisma.role.findMany({
        where,
        include,
        orderBy: [{ isSystem: "desc" }, { name: "asc" }],
      });
      return NextResponse.json(roles);
    }

    // Paginated path
    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(params, ROLE_SORT_FIELDS, "id", [
      { isSystem: "desc" },
      { name: "asc" },
    ]);

    // Search filter
    if (params.search) {
      const searchOR = [
        { name: { contains: params.search, mode: "insensitive" } },
      ];
      if (where.OR) {
        // Wrap existing org-scoping OR and search OR in AND
        where.AND = [{ OR: where.OR as unknown[] }, { OR: searchOR }];
        delete where.OR;
      } else {
        where.OR = searchOR;
      }
    }

    const [roles, total] = await Promise.all([
      prisma.role.findMany({ where, include, ...prismaArgs }),
      prisma.role.count({ where }),
    ]);

    return NextResponse.json(buildPaginatedResponse(roles, total, params), {
      status: 200,
    });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error fetching roles", { error });
    return NextResponse.json(
      { error: "Failed to fetch roles" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAdmin();
    await requireWritableOrg(user);

    // A role without an organization is global and visible to every tenant,
    // so only a platform super-admin may create one.
    if (!user.organizationId) await requireSuperAdmin();

    const body = await req.json();
    const validated = roleSchema.parse(body);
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

    // Force organization from admin's own org — never accept from request body
    const organizationId = user.organizationId || null;

    const existingRole = await prisma.role.findFirst({
      where: {
        name: validated.name,
        organizationId: organizationId || null,
      },
    });

    if (existingRole) {
      return NextResponse.json(
        { error: "Role with this name already exists" },
        { status: 400 },
      );
    }

    const role = await prisma.role.create({
      data: {
        name: validated.name,
        description: validated.description,
        permissions: validated.permissions,
        organizationId: organizationId || null,
        isSystem: false,
      },
    });

    await createAuditLog({
      userId: user.id!,
      action: AUDIT_ACTIONS.CREATE,
      entity: "Role",
      entityId: role.id,
      details: { name: role.name, permissions: role.permissions },
    });

    return NextResponse.json(role, { status: 201 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues }, { status: 400 });
    }
    logger.error("Error creating role", { error });
    return NextResponse.json(
      { error: "Failed to create role" },
      { status: 500 },
    );
  }
}

export async function OPTIONS() {
  const permissions = getAllPermissions().map((p) => p.key);
  return NextResponse.json({ permissions });
}

export const dynamic = "force-dynamic";
