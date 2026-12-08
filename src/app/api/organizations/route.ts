import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requirePermission,
  requireNotDemoMode,
  requireSuperAdmin,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { createOrganizationWithAdminSchema } from "@/lib/validation-organization";
import {
  assertEmailAssignable,
  EmailConflictError,
} from "@/lib/email-ownership";
import { createOrganizationWithFirstAdmin } from "@/lib/organization-creation";
import { createAuditLog, AUDIT_ACTIONS } from "@/lib/audit-log";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import {
  parsePaginationParams,
  buildPrismaArgs,
  buildPaginatedResponse,
} from "@/lib/pagination";
import { logger } from "@/lib/logger";
import { isSuperAdmin } from "@/lib/super-admin";
import { organizationApiSelect } from "@/lib/organizations";

const ORGANIZATION_SORT_FIELDS = ["name", "slug", "createdAt"];

export async function GET(req: NextRequest) {
  try {
    const authUser = await requirePermission("org:view");

    const searchParams = req.nextUrl.searchParams;

    // Scope to the user's own organization to prevent enumeration. A caller
    // without an organization sees nothing unless they are a super-admin
    // (an empty filter would list every tenant).
    let orgFilter: Record<string, unknown> = {};
    if (authUser.organizationId) {
      orgFilter = { id: authUser.organizationId };
    } else if (!(await isSuperAdmin(authUser))) {
      if (!searchParams.has("page")) return NextResponse.json([]);
      return NextResponse.json(
        buildPaginatedResponse([], 0, parsePaginationParams(searchParams)),
        { status: 200 },
      );
    }

    const select = {
      ...organizationApiSelect,
      _count: {
        select: {
          users: { where: { isActive: true } },
          assets: true,
          departments: true,
        },
      },
    };

    // If no `page` param, return all results for backward compatibility
    if (!searchParams.has("page")) {
      const organizations = await prisma.organization.findMany({
        where: orgFilter,
        select,
        orderBy: { name: "asc" },
      });
      return NextResponse.json(organizations);
    }

    // Paginated path
    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(params, ORGANIZATION_SORT_FIELDS, "id", {
      name: "asc",
    });

    const where: Record<string, unknown> = { ...orgFilter };

    // Search filter
    if (params.search) {
      where.OR = [
        { name: { contains: params.search, mode: "insensitive" } },
        { slug: { contains: params.search, mode: "insensitive" } },
      ];
    }

    const [organizations, total] = await Promise.all([
      prisma.organization.findMany({ where, select, ...prismaArgs }),
      prisma.organization.count({ where }),
    ]);

    return NextResponse.json(
      buildPaginatedResponse(organizations, total, params),
      { status: 200 },
    );
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error fetching organizations", { error });
    return NextResponse.json(
      { error: "Failed to fetch organizations" },
      { status: 500 },
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const authUser = await requireSuperAdmin();
    await requireWritableOrg(authUser);

    const body = await req.json();
    const validated = createOrganizationWithAdminSchema.parse(body);

    const existingOrg = await prisma.organization.findUnique({
      where: { slug: validated.slug },
    });

    if (existingOrg) {
      return NextResponse.json(
        { error: "Organization with this slug already exists" },
        { status: 400 },
      );
    }

    // The operator may assign reserved addresses; duplicates are refused. The
    // organization is not created at all when the address is unusable.
    let adminEmail: string;
    try {
      adminEmail = await assertEmailAssignable(validated.admin.email, {
        callerIsSuperAdmin: true,
      });
    } catch (emailError) {
      if (emailError instanceof EmailConflictError) {
        return NextResponse.json(
          { error: "Admin email is already in use", code: "email_in_use" },
          { status: 409 },
        );
      }
      throw emailError;
    }

    const { organization, adminUserId, setPasswordLinkSent } =
      await createOrganizationWithFirstAdmin({
        organization: {
          name: validated.name,
          slug: validated.slug,
          description: validated.description,
          ...(validated.settings
            ? { settings: validated.settings as Prisma.InputJsonValue }
            : {}),
        },
        admin: {
          firstname: validated.admin.firstname,
          lastname: validated.admin.lastname,
          email: adminEmail,
        },
      });

    await createAuditLog({
      userId: authUser.id!,
      action: AUDIT_ACTIONS.CREATE,
      entity: "Organization",
      entityId: organization.id,
      details: {
        name: organization.name,
        slug: organization.slug,
        firstAdminUserId: adminUserId,
        setPasswordLinkSent,
      },
    });

    // A failed mail does not undo the creation: the admin can use "forgot
    // password" with this address to get a link.
    return NextResponse.json(
      {
        ...organization,
        firstAdmin: { userid: adminUserId, email: adminEmail },
        setPasswordLinkSent,
      },
      { status: 201 },
    );
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (error instanceof z.ZodError) {
      return NextResponse.json({ error: error.issues }, { status: 400 });
    }
    // A concurrent creation took the slug or the admin e-mail between the
    // pre-checks and the insert; the transaction rolled back.
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      return NextResponse.json(
        {
          error:
            "An organization with this slug or an account with this e-mail already exists",
        },
        { status: 409 },
      );
    }
    logger.error("Error creating organization", { error });
    return NextResponse.json(
      { error: "Failed to create organization" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
// The org.created delivery runs after the response: 3 attempts of 5 s plus pauses.
export const maxDuration = 30;
