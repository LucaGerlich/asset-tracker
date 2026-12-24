import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import bcrypt from "bcryptjs";
import crypto from "crypto";
import {
  authenticateScim,
  scimHeaders,
  scimError,
  userToScim,
  scimListResponse,
  scimEmailRejection,
  scimFilterWhere,
} from "@/lib/scim";
import { withCapacity } from "@/lib/tenant-limits";
import { LimitError, ForbiddenError } from "@/lib/errors";
import { assertEmailAssignable } from "@/lib/email-ownership";
import { logger, logCatchError } from "@/lib/logger";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { scimCreateUserSchema } from "@/lib/validation";

const USER_SELECT = {
  userid: true,
  username: true,
  firstname: true,
  lastname: true,
  email: true,
  isActive: true,
  externalId: true,
  creation_date: true,
  change_date: true,
} as const;

/**
 * GET /api/scim/v2/Users
 * List users (SCIM 2.0 RFC 7644 Section 3.4.2)
 * Supports: filter, startIndex, count
 */
export async function GET(req: Request) {
  const authResult = await authenticateScim(req);
  if (authResult instanceof NextResponse) return authResult;
  const { organizationId } = authResult;

  try {
    const url = new URL(req.url);
    const startIndex = Math.max(
      1,
      parseInt(url.searchParams.get("startIndex") || "1", 10),
    );
    const count = Math.min(
      100,
      Math.max(1, parseInt(url.searchParams.get("count") || "100", 10)),
    );
    const filter = url.searchParams.get("filter");
    const baseUrl = `${url.protocol}//${url.host}`;

    // Scope to the SCIM token's organization
    const where: Record<string, unknown> = { organizationId };
    if (filter) {
      const condition = scimFilterWhere(filter);
      if (!condition) {
        return NextResponse.json(
          scimError(
            "Unsupported filter. Use userName, externalId or emails.value with eq.",
            400,
            "invalidFilter",
          ),
          { status: 400, headers: scimHeaders() },
        );
      }
      Object.assign(where, condition);
    }

    const [users, total] = await Promise.all([
      prisma.user.findMany({
        where,
        select: USER_SELECT,
        skip: startIndex - 1,
        take: count,
        orderBy: { creation_date: "asc" },
      }),
      prisma.user.count({ where }),
    ]);

    const resources = users.map((u) => userToScim(u, baseUrl));

    return NextResponse.json(scimListResponse(resources, total, startIndex), {
      headers: scimHeaders(),
    });
  } catch (error) {
    logger.error("SCIM GET /Users error", { error });
    return NextResponse.json(scimError("Internal server error", 500), {
      status: 500,
      headers: scimHeaders(),
    });
  }
}

/**
 * POST /api/scim/v2/Users
 * Create user (SCIM 2.0 RFC 7644 Section 3.3)
 */
export async function POST(req: Request) {
  const authResult = await authenticateScim(req);
  if (authResult instanceof NextResponse) return authResult;
  const { organizationId } = authResult;

  try {
    // A body that is not JSON fails the schema like any other wrong value.
    const parsed = scimCreateUserSchema.safeParse(
      await req.json().catch(() => null),
    );
    const url = new URL(req.url);
    const baseUrl = `${url.protocol}//${url.host}`;

    if (!parsed.success) {
      const [issue] = parsed.error.issues;
      const field = issue.path.join(".");
      return NextResponse.json(
        scimError(
          field === "userName" && issue.code !== "custom"
            ? "userName is required"
            : `Invalid value for ${field || "the request body"}`,
          400,
        ),
        { status: 400, headers: scimHeaders() },
      );
    }
    const body = parsed.data;

    const userName = body.userName;
    const givenName = body.name?.givenName || "SCIM";
    const familyName = body.name?.familyName || "User";
    const requestedEmail = body.emails?.[0]?.value;
    const externalId = body.externalId || null;
    const active = body.active !== false;

    const rawEmail = requestedEmail?.trim() ? requestedEmail : null;

    // Scope the duplicate check to this org — usernames/emails may legitimately
    // repeat across tenants, and cross-org checks would leak their existence.
    const existing = await prisma.user.findFirst({
      where: {
        organizationId: organizationId ?? null,
        OR: [
          { username: userName },
          ...(rawEmail ? [{ email: rawEmail }] : []),
          ...(externalId ? [{ externalId }] : []),
        ],
      },
    });

    if (existing) {
      return NextResponse.json(scimError("User already exists", 409), {
        status: 409,
        headers: scimHeaders(),
      });
    }

    // An IdP can never provision a reserved (super-admin) address, and emails
    // are unique across the whole platform, not just this org.
    const email = rawEmail
      ? await assertEmailAssignable(rawEmail, { callerIsSuperAdmin: false })
      : null;

    // Create user with random password (SCIM users auth via IdP)
    const randomPassword = await bcrypt.hash(
      crypto.randomBytes(32).toString("hex"),
      10,
    );

    // SCIM has no session: the token's organization is passed explicitly. Only
    // an active user takes a seat; an inactive one is created without a count.
    const user = await withCapacity(
      organizationId ?? null,
      "users",
      (tx) =>
        tx.user.create({
          data: {
            username: userName,
            email,
            firstname: givenName,
            lastname: familyName,
            password: randomPassword,
            isadmin: false,
            canrequest: true,
            authProvider: "scim",
            externalId,
            isActive: active,
            scimProviderId: externalId,
            scimLastSync: new Date(),
            creation_date: new Date(),
            organizationId,
          },
          select: USER_SELECT,
        }),
      active ? 1 : 0,
    );

    await prisma.accounts
      .create({
        data: {
          userId: user.userid,
          providerId: "credential",
          accountId: user.userid,
          password: randomPassword,
        },
      })
      .catch(logCatchError("BetterAuth credential sync failed"));

    await createAuditLog({
      userId: null,
      organizationId,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.USER,
      entityId: user.userid,
      details: { actor: "SCIM", method: "scim", userName },
    });

    return NextResponse.json(userToScim(user, baseUrl), {
      status: 201,
      headers: scimHeaders(),
    });
  } catch (error) {
    if (error instanceof LimitError || error instanceof ForbiddenError) {
      return NextResponse.json(scimError(error.message, 403), {
        status: 403,
        headers: scimHeaders(),
      });
    }
    const rejection = scimEmailRejection(error);
    if (rejection) return rejection;
    logger.error("SCIM POST /Users error", { error });
    return NextResponse.json(scimError("Internal server error", 500), {
      status: 500,
      headers: scimHeaders(),
    });
  }
}

export const dynamic = "force-dynamic";
