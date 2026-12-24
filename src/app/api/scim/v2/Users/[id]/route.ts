import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  authenticateScim,
  scimHeaders,
  scimError,
  userToScim,
  scimEmailRejection,
} from "@/lib/scim";
import {
  scimReplaceUserSchema,
  scimPatchFieldsSchema,
  scimPatchSchema,
} from "@/lib/validation";
import { logger } from "@/lib/logger";
import { LimitError } from "@/lib/errors";
import { SeatConflictError, withReactivationSeat } from "@/lib/tenant-limits";
import { assertEmailAssignable } from "@/lib/email-ownership";
import {
  ANONYMIZED_REACTIVATION_MESSAGE,
  isAnonymizedEmail,
  passedExpiryReset,
} from "@/lib/user-status";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { guardedAdminDemotion } from "@/lib/admin-demotion";
import type { Prisma } from "@prisma/client";

/** SCIM answer for a refused or conflicting reactivation, or null. */
function seatRejection(error: unknown): NextResponse | null {
  if (error instanceof LimitError) {
    return NextResponse.json(scimError(error.message, 403), {
      status: 403,
      headers: scimHeaders(),
    });
  }
  if (error instanceof SeatConflictError) {
    return NextResponse.json(scimError(error.message, 409), {
      status: 409,
      headers: scimHeaders(),
    });
  }
  return null;
}

/** SCIM answer for reactivating an anonymized user. */
function anonymizedRejection(): NextResponse {
  return NextResponse.json(scimError(ANONYMIZED_REACTIVATION_MESSAGE, 409), {
    status: 409,
    headers: scimHeaders(),
  });
}

/** SCIM answer for a value of the wrong type. */
function invalidValue(path: PropertyKey[]): NextResponse {
  const field = path.join(".") || "the request body";
  return NextResponse.json(scimError(`Invalid value for ${field}`, 400), {
    status: 400,
    headers: scimHeaders(),
  });
}

/**
 * Deactivates through the last-administrator guard of the user form, and ends
 * the sessions in the same transaction.
 */
function deactivateUser<T>(
  organizationId: string,
  userId: string,
  write: (tx: Prisma.TransactionClient) => Promise<T>,
) {
  return guardedAdminDemotion(
    { callerId: null, targetUserIds: [userId], organizationId },
    async (tx) => {
      const result = await write(tx);
      await tx.sessions.deleteMany({ where: { userId } });
      return result;
    },
  );
}

/** SCIM answer for a refused or conflicting deactivation. */
function deactivationRejection(outcome: {
  status: "violation" | "conflict";
  message: string;
}): NextResponse {
  const status = outcome.status === "conflict" ? 409 : 400;
  return NextResponse.json(scimError(outcome.message, status), {
    status,
    headers: scimHeaders(),
  });
}

/** The shapes a patch value is read as; the chosen fields are checked below. */
interface PatchValue {
  [index: number]: { value?: unknown } | undefined;
  active?: unknown;
  userName?: unknown;
  externalId?: unknown;
  name?: { givenName?: unknown; familyName?: unknown };
  emails?: { value?: unknown }[];
}

interface RouteParams {
  params: Promise<{ id: string }>;
}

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
 * GET /api/scim/v2/Users/:id
 * Get single user (SCIM 2.0 RFC 7644 Section 3.4.1)
 */
export async function GET(req: Request, { params }: RouteParams) {
  const authResult = await authenticateScim(req);
  if (authResult instanceof NextResponse) return authResult;
  const { organizationId } = authResult;

  try {
    const { id } = await params;
    const url = new URL(req.url);
    const baseUrl = `${url.protocol}//${url.host}`;

    const user = await prisma.user.findFirst({
      where: { userid: id, organizationId },
      select: USER_SELECT,
    });

    if (!user) {
      return NextResponse.json(scimError("User not found", 404), {
        status: 404,
        headers: scimHeaders(),
      });
    }

    return NextResponse.json(userToScim(user, baseUrl), {
      headers: scimHeaders(),
    });
  } catch (error) {
    logger.error("SCIM GET /Users/:id error", { error });
    return NextResponse.json(scimError("Internal server error", 500), {
      status: 500,
      headers: scimHeaders(),
    });
  }
}

/**
 * PUT /api/scim/v2/Users/:id
 * Replace user (SCIM 2.0 RFC 7644 Section 3.5.1)
 */
export async function PUT(req: Request, { params }: RouteParams) {
  const authResult = await authenticateScim(req);
  if (authResult instanceof NextResponse) return authResult;
  const { organizationId } = authResult;

  try {
    const { id } = await params;
    const parsed = scimReplaceUserSchema.safeParse(
      await req.json().catch(() => null),
    );
    if (!parsed.success) return invalidValue(parsed.error.issues[0].path);
    const body = parsed.data;
    const url = new URL(req.url);
    const baseUrl = `${url.protocol}//${url.host}`;

    const existing = await prisma.user.findFirst({
      where: { userid: id, organizationId },
      select: {
        userid: true,
        isActive: true,
        email: true,
        accessExpiresAt: true,
      },
    });

    if (!existing) {
      return NextResponse.json(scimError("User not found", 404), {
        status: 404,
        headers: scimHeaders(),
      });
    }

    // IdPs can never assign a reserved (super-admin) or already-used address.
    const requestedEmail = body.emails?.[0]?.value;
    const email = requestedEmail?.trim()
      ? await assertEmailAssignable(requestedEmail, {
          excludeUserId: id,
          callerIsSuperAdmin: false,
        })
      : undefined;

    const reactivating = body.active === true && !existing.isActive;
    if (reactivating && isAnonymizedEmail(existing.email)) {
      return anonymizedRejection();
    }

    const writeUser = (db: Pick<typeof prisma, "user">) =>
      db.user.update({
        where: { userid: id, organizationId },
        data: {
          ...(reactivating ? passedExpiryReset(existing.accessExpiresAt) : {}),
          username: body.userName || undefined,
          firstname: body.name?.givenName || undefined,
          lastname: body.name?.familyName || undefined,
          email,
          isActive: body.active ?? undefined,
          externalId: body.externalId || undefined,
          scimLastSync: new Date(),
          change_date: new Date(),
        },
        select: USER_SELECT,
      });
    let user: Awaited<ReturnType<typeof writeUser>>;
    if (body.active === false) {
      const outcome = await deactivateUser(organizationId, id, writeUser);
      if (outcome.status !== "ok") return deactivationRejection(outcome);
      user = outcome.result;
    } else {
      user = reactivating
        ? await withReactivationSeat(organizationId, id, writeUser)
        : await writeUser(prisma);
    }

    await createAuditLog({
      userId: null,
      organizationId,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.USER,
      entityId: user.userid,
      details: { actor: "SCIM", method: "scim" },
    });

    return NextResponse.json(userToScim(user, baseUrl), {
      headers: scimHeaders(),
    });
  } catch (error) {
    const rejection = scimEmailRejection(error) ?? seatRejection(error);
    if (rejection) return rejection;
    logger.error("SCIM PUT /Users/:id error", { error });
    return NextResponse.json(scimError("Internal server error", 500), {
      status: 500,
      headers: scimHeaders(),
    });
  }
}

/**
 * PATCH /api/scim/v2/Users/:id
 * Partial update (SCIM 2.0 RFC 7644 Section 3.5.2)
 * Supports "Operations" array with op: replace/add
 */
export async function PATCH(req: Request, { params }: RouteParams) {
  const authResult = await authenticateScim(req);
  if (authResult instanceof NextResponse) return authResult;
  const { organizationId } = authResult;

  try {
    const { id } = await params;
    const parsed = scimPatchSchema.safeParse(
      await req.json().catch(() => null),
    );
    if (!parsed.success) return invalidValue(parsed.error.issues[0].path);
    const body = parsed.data;
    const url = new URL(req.url);
    const baseUrl = `${url.protocol}//${url.host}`;

    const existing = await prisma.user.findFirst({
      where: { userid: id, organizationId },
      select: {
        userid: true,
        isActive: true,
        email: true,
        accessExpiresAt: true,
      },
    });

    if (!existing) {
      return NextResponse.json(scimError("User not found", 404), {
        status: 404,
        headers: scimHeaders(),
      });
    }

    const updateData: Record<string, unknown> = {
      scimLastSync: new Date(),
      change_date: new Date(),
    };

    const operations = body.Operations || body.operations || [];
    for (const op of operations) {
      const path = op.path?.toLowerCase();
      const value = op.value as PatchValue | undefined;

      if (
        path === "active" ||
        (!path && typeof value === "object" && "active" in value)
      ) {
        updateData.isActive = path ? value : value?.active;
      }
      if (
        path === "username" ||
        (!path && typeof value === "object" && "userName" in value)
      ) {
        updateData.username = path ? value : value?.userName;
      }
      if (path === "name.givenname") {
        updateData.firstname = value;
      }
      if (path === "name.familyname") {
        updateData.lastname = value;
      }
      if (path === 'emails[type eq "work"].value' || path === "emails") {
        const email = typeof value === "string" ? value : value?.[0]?.value;
        if (email) updateData.email = email;
      }
      if (path === "externalid") {
        updateData.externalId = value;
      }

      // Handle bulk value object without path (Azure AD pattern)
      if (!path && typeof value === "object") {
        if (value.name?.givenName) updateData.firstname = value.name.givenName;
        if (value.name?.familyName) updateData.lastname = value.name.familyName;
        if (value.emails?.[0]?.value) updateData.email = value.emails[0].value;
        if (value.userName) updateData.username = value.userName;
        if (value.externalId) updateData.externalId = value.externalId;
      }
    }

    // Whitelist allowed fields to prevent privilege escalation
    const ALLOWED_SCIM_FIELDS = new Set([
      "firstname",
      "lastname",
      "email",
      "username",
      "isActive",
      "externalId",
    ]);
    const sanitized: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(updateData)) {
      if (ALLOWED_SCIM_FIELDS.has(key)) sanitized[key] = value;
    }

    const checked = scimPatchFieldsSchema.safeParse(sanitized);
    if (!checked.success) return invalidValue(checked.error.issues[0].path);
    if (checked.data.isActive !== undefined) {
      sanitized.isActive = checked.data.isActive;
    }

    // IdPs can never assign a reserved (super-admin) or already-used address.
    if (sanitized.email !== undefined) {
      sanitized.email =
        typeof sanitized.email === "string" && sanitized.email.trim()
          ? await assertEmailAssignable(sanitized.email, {
              excludeUserId: id,
              callerIsSuperAdmin: false,
            })
          : undefined;
    }

    const reactivating = sanitized.isActive === true && !existing.isActive;
    if (reactivating && isAnonymizedEmail(existing.email)) {
      return anonymizedRejection();
    }

    const writeUser = (db: Pick<typeof prisma, "user">) =>
      db.user.update({
        where: { userid: id, organizationId },
        data: {
          ...(reactivating ? passedExpiryReset(existing.accessExpiresAt) : {}),
          ...sanitized,
          scimLastSync: new Date(),
          change_date: new Date(),
        },
        select: USER_SELECT,
      });
    let user: Awaited<ReturnType<typeof writeUser>>;
    if (sanitized.isActive === false) {
      const outcome = await deactivateUser(organizationId, id, writeUser);
      if (outcome.status !== "ok") return deactivationRejection(outcome);
      user = outcome.result;
    } else {
      user = reactivating
        ? await withReactivationSeat(organizationId, id, writeUser)
        : await writeUser(prisma);
    }

    await createAuditLog({
      userId: null,
      organizationId,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.USER,
      entityId: user.userid,
      details: {
        actor: "SCIM",
        method: "scim-patch",
        operations: operations.length,
      },
    });

    return NextResponse.json(userToScim(user, baseUrl), {
      headers: scimHeaders(),
    });
  } catch (error) {
    const rejection = scimEmailRejection(error) ?? seatRejection(error);
    if (rejection) return rejection;
    logger.error("SCIM PATCH /Users/:id error", { error });
    return NextResponse.json(scimError("Internal server error", 500), {
      status: 500,
      headers: scimHeaders(),
    });
  }
}

/**
 * DELETE /api/scim/v2/Users/:id
 * Soft-delete user (SCIM 2.0 RFC 7644 Section 3.6)
 * Sets isActive=false rather than hard-deleting.
 */
export async function DELETE(req: Request, { params }: RouteParams) {
  const authResult = await authenticateScim(req);
  if (authResult instanceof NextResponse) return authResult;
  const { organizationId } = authResult;

  try {
    const { id } = await params;

    const existing = await prisma.user.findFirst({
      where: { userid: id, organizationId },
      select: { userid: true },
    });

    if (!existing) {
      return NextResponse.json(scimError("User not found", 404), {
        status: 404,
        headers: scimHeaders(),
      });
    }

    // Soft-delete: deactivate the user
    const outcome = await deactivateUser(organizationId, id, (tx) =>
      tx.user.update({
        where: { userid: id, organizationId },
        data: {
          isActive: false,
          scimLastSync: new Date(),
          change_date: new Date(),
        },
      }),
    );
    if (outcome.status !== "ok") return deactivationRejection(outcome);

    await createAuditLog({
      userId: null,
      organizationId,
      action: AUDIT_ACTIONS.DELETE,
      entity: AUDIT_ENTITIES.USER,
      entityId: id,
      details: { actor: "SCIM", method: "scim", softDelete: true },
    });

    return new NextResponse(null, { status: 204 });
  } catch (error) {
    logger.error("SCIM DELETE /Users/:id error", { error });
    return NextResponse.json(scimError("Internal server error", 500), {
      status: 500,
      headers: scimHeaders(),
    });
  }
}

export const dynamic = "force-dynamic";
