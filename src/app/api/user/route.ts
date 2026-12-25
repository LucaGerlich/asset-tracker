import { type NextRequest, NextResponse } from "next/server";
import prisma from "../../../lib/prisma";
import { searchIdsByFullText } from "@/lib/fulltext-search";
import {
  requireApiAuth,
  requirePermission,
  isAdminActor,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiKeyFromHeaders } from "@/lib/api-key-header";
import { apiErrorResponse } from "@/lib/errors";
import {
  findForeignReference,
  foreignReferenceError,
} from "@/lib/org-references";
import {
  assertEmailAssignable,
  EmailConflictError,
} from "@/lib/email-ownership";
import { isSuperAdmin } from "@/lib/super-admin";
import { hasPermission } from "@/lib/rbac";
import {
  getOrganizationContext,
  scopeToOrganization,
} from "@/lib/organization-context";
import {
  applyDepartmentScopeToUsers,
  getVisibleDepartmentIds,
} from "@/lib/department-access";
import {
  updateUserSchema,
  userUpdateTargetSchema,
  validateBody,
} from "@/lib/validation";
import { setUserPassword } from "@/lib/auth-utils";
import {
  assertSeatForReactivation,
  SeatConflictError,
  withReactivationSeat,
} from "@/lib/tenant-limits";
import {
  ANONYMIZED_REACTIVATION_MESSAGE,
  hasExpired,
  isAnonymizedEmail,
} from "@/lib/user-status";
import {
  demotionFailureResponse,
  guardedAdminDemotion,
} from "@/lib/admin-demotion";
import {
  parsePaginationParams,
  buildPrismaArgs,
  buildPaginatedResponse,
} from "@/lib/pagination";
import { logger } from "@/lib/logger";
import { AUDIT_ACTIONS, AUDIT_ENTITIES, createAuditLog } from "@/lib/audit-log";
import { triggerWebhook } from "@/lib/webhooks";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { memberUserSelect } from "@/lib/user-select";
import type { Prisma } from "@prisma/client";

const USER_SORT_FIELDS = ["firstname", "lastname", "email", "creation_date"];

/**
 * Non-admins see colleagues with public columns only: no SCIM/SSO
 * bookkeeping, auth provider, 2FA state or access-expiry dates.
 */
const viewerSelect = (isAdmin: boolean): { select?: Prisma.userSelect } =>
  isAdmin ? {} : { select: memberUserSelect };

const stripPassword = (user) => {
  if (!user) return user;
  const { password: _password, ldapDN: _ldapDN, ...rest } = user;
  return rest;
};

// Optional query: ?id=<userid>
// Pagination: ?page=1&pageSize=25&sortBy=lastname&sortOrder=asc&search=keyword
const STALE_VERSION = Symbol("stale-version");

/** Columns a form clears by sending an empty value. */
const NULLABLE_FIELDS = new Set([
  "username",
  "email",
  "lan",
  "departmentId",
  "accessExpiresAt",
]);

export async function GET(req: NextRequest) {
  try {
    // An API key needs the user:view scope; a signed-in user may at least read
    // their own profile. A key never counts as an administrator, so it gets the
    // columns a colleague with that permission gets, its owner's row included.
    const viaApiKey = apiKeyFromHeaders(req.headers) !== null;
    const authUser = viaApiKey
      ? await requirePermission("user:view")
      : await requireApiAuth();
    const ownFullProfile = (id: string) => !viaApiKey && authUser.id === id;
    const searchParams = req.nextUrl.searchParams;
    const id = searchParams.get("id");

    if (id) {
      // Users can view their own profile; others need user:view permission
      if (authUser.id !== id) {
        const canViewUsers =
          authUser.isAdmin ||
          (authUser.id ? await hasPermission(authUser.id, "user:view") : false);
        if (!canViewUsers) {
          return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
      }

      // Scope to organization (except for own profile). Colleagues are shown
      // to non-admins with public columns only.
      let user;
      if (ownFullProfile(id)) {
        user = await prisma.user.findUnique({ where: { userid: id } });
      } else {
        const orgContext = await getOrganizationContext();
        const orgId = orgContext?.organization?.id;
        user = await prisma.user.findFirst({
          where: await applyDepartmentScopeToUsers(
            scopeToOrganization({ userid: id }, orgId),
            authUser,
          ),
          ...viewerSelect(isAdminActor(authUser)),
        });
      }

      if (!user) {
        return NextResponse.json(
          { error: `User with id ${id} not found` },
          { status: 404 },
        );
      }
      return NextResponse.json(stripPassword(user), { status: 200 });
    }

    // Listing all users requires user:view permission
    const canViewUsers =
      authUser.isAdmin ||
      (authUser.id ? await hasPermission(authUser.id, "user:view") : false);
    if (!canViewUsers) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const orgContext = await getOrganizationContext();
    const orgId = orgContext?.organization?.id;
    const listSelect = viewerSelect(isAdminActor(authUser));

    // If no `page` param, return all results for backward compatibility
    if (!searchParams.has("page")) {
      const baseWhere = scopeToOrganization({}, orgId);
      const where = await applyDepartmentScopeToUsers(baseWhere, authUser);
      const users = await prisma.user.findMany({ where, ...listSelect });
      return NextResponse.json(users.map(stripPassword), { status: 200 });
    }

    // Paginated path
    const params = parsePaginationParams(searchParams);
    const prismaArgs = buildPrismaArgs(params, USER_SORT_FIELDS, "userid", [
      { lastname: "asc" },
      { firstname: "asc" },
    ]);

    const baseWhere: Record<string, unknown> = scopeToOrganization({}, orgId);

    let searchTruncated = false;
    // Full-text search using tsvector GIN index (falls back to ILIKE if needed)
    if (params.search) {
      const fullText = await searchIdsByFullText("user", orgId, params.search);
      const matchingIds = fullText?.ids ?? null;
      searchTruncated = fullText?.truncated ?? false;

      if (matchingIds && matchingIds.length > 0) {
        baseWhere.userid = { in: matchingIds };
      } else {
        // Fallback to ILIKE when tsvector found nothing or the query failed (e.g. migration not applied yet)
        baseWhere.OR = [
          { firstname: { contains: params.search, mode: "insensitive" } },
          { lastname: { contains: params.search, mode: "insensitive" } },
          { email: { contains: params.search, mode: "insensitive" } },
          { username: { contains: params.search, mode: "insensitive" } },
        ];
      }
    }

    const where = await applyDepartmentScopeToUsers(baseWhere, authUser);

    // The cap applies to the org-wide match set, before the department scope
    // narrows it. A department-scoped caller must not learn that more than
    // 1000 users match organization-wide.
    const truncated =
      searchTruncated && (await getVisibleDepartmentIds(authUser)) === null;

    const [users, total] = await Promise.all([
      prisma.user.findMany({ where, ...prismaArgs, ...listSelect }),
      prisma.user.count({ where }),
    ]);

    return NextResponse.json(
      buildPaginatedResponse(users.map(stripPassword), total, params, {
        truncated,
      }),
      { status: 200 },
    );
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("GET /api/user error", { error });
    return NextResponse.json(
      { error: "Failed to fetch users" },
      { status: 500 },
    );
  }
}

// PUT /api/user
// Body must include userid; any provided fields will be updated
export async function PUT(req: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const authUser = await requireApiAuth();
    await requireWritableOrg(authUser);
    const body = validateBody(userUpdateTargetSchema, await req.json());
    if (body instanceof NextResponse) return body;
    const { userid, password, _expectedVersion, ...data } = body;

    if (!authUser.isAdmin && authUser.id !== userid) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    // Resolve the target inside the caller's org before anything that could
    // reveal whether the id exists elsewhere (such as the version check
    // below): a foreign and a missing user must look the same.
    const targetUser = await prisma.user.findFirst({
      where: scopeToOrganization({ userid }, authUser.organizationId),
      select: {
        change_date: true,
        email: true,
        username: true,
        isActive: true,
        accessExpiresAt: true,
      },
    });
    if (!targetUser) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    if (
      _expectedVersion &&
      targetUser.change_date &&
      new Date(_expectedVersion).getTime() !==
        new Date(targetUser.change_date).getTime()
    ) {
      return NextResponse.json(
        {
          error:
            "This user was modified by another admin. Please refresh and try again.",
        },
        { status: 409 },
      );
    }

    // A user's own password and email are credentials: they change through
    // /api/auth/change-password (current password, rate limit, session
    // revocation) and the email-change flow, not through this profile route.
    // The edit form echoes the unchanged email back, which stays allowed. A
    // user without a stored email may set one, since there is nothing to protect.
    const isSelf = authUser.id === userid;
    if (isSelf) {
      if (typeof password === "string" && password.length > 0) {
        return NextResponse.json(
          {
            error:
              "Use the change password flow in your account settings to change your own password",
          },
          { status: 400 },
        );
      }
      if (
        targetUser.email &&
        typeof data.email === "string" &&
        data.email !== "" &&
        data.email.toLowerCase() !== targetUser.email.toLowerCase()
      ) {
        return NextResponse.json(
          {
            error:
              "Your own email address cannot be changed here. Ask an administrator.",
          },
          { status: 400 },
        );
      }
    }

    const schema = authUser.isAdmin
      ? updateUserSchema
      : updateUserSchema.omit({
          isadmin: true,
          canrequest: true,
          isActive: true,
          departmentId: true,
          accessExpiresAt: true,
        });

    // An empty value clears a nullable column; any other field is validated
    // as sent, so it is refused with a sentence.
    const cleanedData: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(data)) {
      cleanedData[key] =
        value === "" && NULLABLE_FIELDS.has(key) ? null : value;
    }
    // An account signs in with its address, so a stored one can only be
    // replaced. An account without one echoes the empty field.
    if (cleanedData.email === null) {
      if (targetUser.email) {
        return NextResponse.json(
          {
            error:
              "An email address cannot be removed, because the account needs it to sign in. Enter another address instead.",
          },
          { status: 400 },
        );
      }
      delete cleanedData.email;
    }
    // Invite, SSO and SCIM users have their email as username, which the
    // no-"@" username policy rejects. The edit form echoes it back unchanged,
    // so the policy only applies when the username actually changes.
    if (cleanedData.username === targetUser.username) {
      delete cleanedData.username;
    }

    const validationResult = schema.strict().safeParse({
      ...cleanedData,
      ...(typeof password === "string" && password.length > 0
        ? { password }
        : {}),
    });

    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: validationResult.error.issues[0].message,
          details: validationResult.error.issues,
        },
        { status: 400 },
      );
    }

    // departmentId is admin-only; the non-admin schema omits it.
    const foreign = await findForeignReference(authUser.organizationId, {
      department: (validationResult.data as { departmentId?: string | null })
        .departmentId,
    });
    if (foreign) {
      return NextResponse.json(foreignReferenceError(foreign), {
        status: 400,
      });
    }

    const updateData = { ...validationResult.data } as Record<string, unknown>;
    // Strip password from profile update — it goes to accounts.password via setUserPassword.
    const newPassword = updateData.password as string | undefined;
    delete updateData.password;

    // A stored own email is never rewritten here (see above); an echoed value
    // is dropped. Only a missing email can be set.
    if (isSelf && targetUser.email) delete updateData.email;

    // Only an email that is actually being set needs an ownership check.
    if (typeof updateData.email === "string") {
      updateData.email = await assertEmailAssignable(updateData.email, {
        excludeUserId: userid,
        callerIsSuperAdmin: await isSuperAdmin(authUser),
      });
    }

    // Convert accessExpiresAt string to Date or null; only a change is written.
    if ("accessExpiresAt" in updateData) {
      const expiry = updateData.accessExpiresAt
        ? new Date(updateData.accessExpiresAt as string)
        : null;
      updateData.accessExpiresAt = expiry;
      if (
        expiry &&
        expiry.getTime() === targetUser.accessExpiresAt?.getTime()
      ) {
        delete updateData.accessExpiresAt;
      }
    }

    // Activation status: only a real change is applied and audited.
    const requestedActive = updateData.isActive as boolean | undefined;
    if (requestedActive !== undefined && isSelf && !requestedActive) {
      return NextResponse.json(
        { error: "You cannot deactivate your own account." },
        { status: 400 },
      );
    }
    if (requestedActive === targetUser.isActive) delete updateData.isActive;
    const deactivating = requestedActive === false && "isActive" in updateData;
    const reactivating = requestedActive === true && "isActive" in updateData;

    if (reactivating && isAnonymizedEmail(targetUser.email)) {
      return NextResponse.json(
        { error: ANONYMIZED_REACTIVATION_MESSAGE },
        { status: 409 },
      );
    }

    if (reactivating) {
      // An expiry that already passed would deactivate the user again.
      const effectiveExpiry =
        "accessExpiresAt" in updateData
          ? (updateData.accessExpiresAt as Date | null)
          : targetUser.accessExpiresAt;
      if (hasExpired(effectiveExpiry)) updateData.accessExpiresAt = null;
    }

    const settingExpiry = updateData.accessExpiresAt instanceof Date;
    if (settingExpiry && isSelf) {
      return NextResponse.json(
        { error: "You cannot set an expiry date on your own account." },
        { status: 400 },
      );
    }

    const applyUpdate = async (db: Pick<typeof prisma, "user">) => {
      if (_expectedVersion) {
        // Atomic optimistic-lock write: only update if change_date still
        // matches the version the client loaded, closing the read-check →
        // write window.
        const result = await db.user.updateMany({
          where: scopeToOrganization(
            { userid, change_date: new Date(_expectedVersion) },
            authUser.organizationId,
          ),
          data: {
            ...updateData,
            change_date: new Date(),
          },
        });
        if (result.count === 0) return STALE_VERSION;
        return db.user.findUnique({ where: { userid } });
      }
      return db.user.update({
        where: scopeToOrganization({ userid }, authUser.organizationId),
        data: {
          ...updateData,
          change_date: new Date(),
        },
      });
    };

    // Removing admin rights, deactivating or setting an expiry goes through the
    // same guard as the permissions routes: no self-demotion and never the
    // org's last active admin. The check and the write share one Serializable transaction so two
    // admins demoting each other at once cannot both pass. A deactivated user's
    // sessions are deleted in that transaction so they stop working at once.
    const applyGuardedUpdate = async (tx: Prisma.TransactionClient) => {
      if (reactivating) {
        await assertSeatForReactivation(tx, authUser.organizationId, userid);
      }
      const result = await applyUpdate(tx);
      if (deactivating && result && result !== STALE_VERSION) {
        await tx.sessions.deleteMany({ where: { userId: userid } });
      }
      return result;
    };

    let updated: Awaited<ReturnType<typeof applyUpdate>>;
    if (
      (validationResult.data as { isadmin?: boolean }).isadmin === false ||
      deactivating ||
      settingExpiry
    ) {
      const outcome = await guardedAdminDemotion(
        {
          callerId: authUser.id,
          targetUserIds: [userid],
          organizationId: authUser.organizationId,
        },
        applyGuardedUpdate,
      );
      if (outcome.status !== "ok") return demotionFailureResponse(outcome);
      updated = outcome.result;
    } else if (reactivating) {
      updated = await withReactivationSeat(
        authUser.organizationId,
        userid,
        applyUpdate,
      );
    } else {
      updated = await applyUpdate(prisma);
    }

    if (updated === STALE_VERSION) {
      return NextResponse.json(
        {
          error:
            "This user was modified by another admin. Please refresh and try again.",
        },
        { status: 409 },
      );
    }

    if (!updated) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Never the caller's own account (refused above): the sessions that end are
    // those of the person whose password was set.
    if (newPassword) {
      await prisma.$transaction(async (tx) => {
        await setUserPassword(userid, newPassword, tx);
        await tx.sessions.deleteMany({ where: { userId: userid } });
      });
    }

    const changedKeys = [
      ...Object.keys(updateData),
      ...(newPassword ? ["password"] : []),
    ];

    await createAuditLog({
      userId: authUser.id ?? null,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.USER,
      entityId: userid,
      details: { changedKeys },
    });

    triggerWebhook(
      "user.updated",
      {
        userId: userid,
        changes: changedKeys,
      },
      updated.organizationId,
    ).catch(() => {});

    await invalidateCacheByPrefix("users").catch(() => {});
    await invalidateCacheByPrefix("user_count").catch(() => {});

    return NextResponse.json(stripPassword(updated), { status: 200 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (error instanceof SeatConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof EmailConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    // Usernames are unique across organizations; the answer names none.
    if (error instanceof Object && "code" in error && error.code === "P2002") {
      return NextResponse.json(
        { error: "A user with this username or email already exists" },
        { status: 409 },
      );
    }
    logger.error("PUT /api/user error", { error });
    return NextResponse.json(
      { error: "Failed to update user" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
