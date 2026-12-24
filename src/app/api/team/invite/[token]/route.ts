import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { requireNotDemoMode } from "@/lib/api-auth";
import { setUserPassword } from "@/lib/auth-utils";
import {
  MIN_PASSWORD_LENGTH,
  MIN_PASSWORD_MESSAGE,
} from "@/lib/password-policy";
import { logger } from "@/lib/logger";
import { acceptInvitationSchema } from "@/lib/validation";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { apiErrorResponse } from "@/lib/errors";
import {
  assertEmailAssignable,
  EmailConflictError,
} from "@/lib/email-ownership";
import { auth } from "@/lib/auth";
import { assertCapacity, withCapacity } from "@/lib/tenant-limits";
import { resolveOrgStatus } from "@/lib/org-suspension";
import { headers } from "next/headers";
import { findUserByEmailInsensitive } from "@/lib/user-email-query";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";

export const dynamic = "force-dynamic";

const OTHER_ORGANIZATION_MESSAGE =
  "This account already belongs to another organisation. Ask your current administrator to remove you first.";

/** Why a non-pending invitation cannot be used (anything else: generic). */
const UNAVAILABLE_MESSAGES: Record<string, string> = {
  accepted: "Invitation has already been accepted",
  revoked: "Invitation was revoked",
  cancelled: "Invitation was cancelled",
};

const MISSING_FIELDS_MESSAGE =
  "First name, last name, and password are required";

const ALREADY_USED_RESPONSE = {
  error: UNAVAILABLE_MESSAGES.accepted,
};

/**
 * Take the invitation: only one caller can move it from pending to accepted,
 * so a double submit cannot accept it twice.
 */
async function claimInvitation(
  db: Pick<typeof prisma, "teamInvitation">,
  invitationId: string,
): Promise<boolean> {
  const { count } = await db.teamInvitation.updateMany({
    where: { id: invitationId, status: "pending" },
    data: { status: "accepted", acceptedAt: new Date() },
  });
  return count > 0;
}

/**
 * Whether the invited account of this organization has never had a way to sign
 * in: a local account without a password or linked login. It cannot be asked to
 * sign in first, so the mailed link is its proof.
 */
async function isAwaitingPassword(
  userid: string,
  organizationId: string,
): Promise<boolean> {
  const user = await prisma.user.findFirst({
    where: {
      userid,
      organizationId,
      authProvider: "local",
      isActive: true,
      OR: [{ accessExpiresAt: null }, { accessExpiresAt: { gt: new Date() } }],
      password: null,
      accounts: { none: {} },
    },
    select: { userid: true },
  });
  return user !== null;
}

async function findAndValidateInvitation(token: string) {
  const invitation = await prisma.teamInvitation.findUnique({
    where: { token },
    include: {
      organization: {
        select: {
          id: true,
          name: true,
          isActive: true,
          suspendedAt: true,
          lockedAt: true,
        },
      },
      role: { select: { id: true, name: true, organizationId: true } },
      inviter: { select: { firstname: true, lastname: true } },
    },
  });

  if (!invitation) {
    return { error: "Invitation not found", status: 404, invitation: null };
  }

  // Only a pending invitation can be used; accepted, revoked, cancelled and
  // any other status are dead links.
  if (invitation.status !== "pending") {
    return {
      error:
        UNAVAILABLE_MESSAGES[invitation.status] ??
        "Invitation is no longer available",
      status: 410,
      invitation: null,
    };
  }

  if (new Date() > new Date(invitation.expiresAt)) {
    return { error: "Invitation has expired", status: 410, invitation: null };
  }

  // Invitations created before roles were checked at creation may name another
  // organization's role. Global roles (no organization) are fine.
  const roleOrgId = invitation.role?.organizationId;
  if (roleOrgId && roleOrgId !== invitation.organization.id) {
    return {
      error: "Invitation is no longer available",
      status: 410,
      invitation: null,
    };
  }

  // Nobody joins an organization that is locked or in its billing grace
  // period; the invitation stays pending and works again after reactivation.
  if (resolveOrgStatus(invitation.organization) !== "active") {
    return {
      error: "This organization is currently unavailable",
      status: 403,
      invitation: null,
    };
  }

  return { error: null, status: 200, invitation };
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    const { token } = await params;
    const { error, status, invitation } =
      await findAndValidateInvitation(token);

    if (error || !invitation) {
      return NextResponse.json({ error }, { status });
    }

    return NextResponse.json({
      id: invitation.id,
      email: invitation.email,
      organization: {
        id: invitation.organization.id,
        name: invitation.organization.name,
      },
      role: invitation.role
        ? { id: invitation.role.id, name: invitation.role.name }
        : null,
      inviter: invitation.inviter,
      expiresAt: invitation.expiresAt,
      createdAt: invitation.createdAt,
    });
  } catch (err) {
    logger.error("Error validating invitation", { error: err });
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const { token } = await params;
    const { error, status, invitation } =
      await findAndValidateInvitation(token);

    if (error || !invitation) {
      return NextResponse.json({ error }, { status });
    }

    const parsed = acceptInvitationSchema.safeParse(await request.json());
    if (!parsed.success) {
      // The form shows the error as it is, so it has to name the field.
      return NextResponse.json(
        { error: parsed.error.issues.map((i) => i.message).join(". ") },
        { status: 400 },
      );
    }
    const { firstname, lastname, password } = parsed.data;

    const existingUser = await findUserByEmailInsensitive(invitation.email);
    let acceptedUserId: string;

    if (existingUser) {
      // Existing users must be authenticated and own the invited email.
      // Without this, anyone with the token could act on someone else's account.
      const session = await auth.api.getSession({
        headers: await headers(),
      });
      const signedInAsInvitee =
        session?.user?.email?.toLowerCase() === invitation.email.toLowerCase();
      const setsFirstPassword =
        !signedInAsInvitee &&
        (await isAwaitingPassword(
          existingUser.userid,
          invitation.organization.id,
        ));
      if (!signedInAsInvitee && !setsFirstPassword) {
        return NextResponse.json(
          {
            error:
              "You must be logged in as the invited user to accept this invitation",
          },
          { status: 401 },
        );
      }
      if (setsFirstPassword) {
        if (!firstname || !lastname || !password) {
          return NextResponse.json(
            { error: MISSING_FIELDS_MESSAGE },
            { status: 400 },
          );
        }
        if (password.length < MIN_PASSWORD_LENGTH) {
          return NextResponse.json(
            { error: MIN_PASSWORD_MESSAGE },
            { status: 400 },
          );
        }
      }

      // An invitation never moves a user out of their organisation.
      if (
        existingUser.organizationId !== null &&
        existingUser.organizationId !== invitation.organization.id
      ) {
        return NextResponse.json(
          { error: OTHER_ORGANIZATION_MESSAGE },
          { status: 409 },
        );
      }

      acceptedUserId = existingUser.userid;
      const joinsOrganization = existingUser.organizationId === null;

      const claimed = await prisma.$transaction(async (tx) => {
        if (!(await claimInvitation(tx, invitation.id))) return false;

        if (setsFirstPassword) {
          await tx.user.update({
            where: {
              userid: existingUser.userid,
              organizationId: invitation.organization.id,
            },
            data: { firstname: firstname!, lastname: lastname! },
          });
          await setUserPassword(existingUser.userid, password!, tx);
        }

        if (joinsOrganization) {
          await assertCapacity(tx, invitation.organization.id, "users");
          // A user without an organisation starts clean: permissions are the
          // union of all of a user's roles, so leftover roles must not carry
          // over. Drop every role, then grant the invited one.
          await tx.user.update({
            where: { userid: existingUser.userid },
            data: {
              organizationId: invitation.organization.id,
              isadmin: false,
              departmentId: null,
            },
          });
          await tx.userRole.deleteMany({
            where: { userId: existingUser.userid },
          });
        }

        // Assign role if specified
        if (invitation.role) {
          await tx.userRole.upsert({
            where: {
              userId_roleId: {
                userId: existingUser.userid,
                roleId: invitation.role.id,
              },
            },
            create: {
              userId: existingUser.userid,
              roleId: invitation.role.id,
              grantedBy: invitation.invitedBy,
            },
            update: {},
          });
        }
        return true;
      });
      if (!claimed) {
        return NextResponse.json(ALREADY_USED_RESPONSE, { status: 410 });
      }
    } else {
      if (!firstname || !lastname || !password) {
        return NextResponse.json(
          { error: MISSING_FIELDS_MESSAGE },
          { status: 400 },
        );
      }

      if (password.length < MIN_PASSWORD_LENGTH) {
        return NextResponse.json(
          { error: MIN_PASSWORD_MESSAGE },
          { status: 400 },
        );
      }

      // Accepting an invite must never claim a reserved (super-admin) address
      // or one that only differs from an existing user's by case.
      const email = await assertEmailAssignable(invitation.email, {
        callerIsSuperAdmin: false,
      });

      if (!(await claimInvitation(prisma, invitation.id))) {
        return NextResponse.json(ALREADY_USED_RESPONSE, { status: 410 });
      }

      try {
        // Create new user without a password column write — setUserPassword handles
        // both user.password and accounts.password atomically right after creation.
        const newUser = await withCapacity(
          invitation.organization.id,
          "users",
          (tx) =>
            tx.user.create({
              data: {
                firstname,
                lastname,
                email,
                username: email,
                isadmin: false,
                canrequest: true,
                organizationId: invitation.organization.id,
                creation_date: new Date(),
              },
            }),
        );

        acceptedUserId = newUser.userid;

        // Set credential password (writes to user.password + accounts.password upsert)
        await setUserPassword(newUser.userid, password);

        // Assign role if specified
        if (invitation.role) {
          await prisma.userRole.create({
            data: {
              userId: newUser.userid,
              roleId: invitation.role.id,
              grantedBy: invitation.invitedBy,
            },
          });
        }
      } catch (creationError) {
        // Give the invitation back so the person can try again.
        await prisma.teamInvitation.updateMany({
          where: { id: invitation.id, status: "accepted" },
          data: { status: "pending", acceptedAt: null },
        });
        throw creationError;
      }
    }

    // Acceptance adds a user or changes one: drop the cached user lists.
    await invalidateCacheByPrefix("users").catch(() => {});
    await invalidateCacheByPrefix("user_count").catch(() => {});

    await createAuditLog({
      userId: acceptedUserId,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.TEAM_INVITATION,
      entityId: invitation.id,
      details: {
        event: "accepted",
        invitationId: invitation.id,
        role: invitation.role?.name ?? null,
      },
    });

    return NextResponse.json({
      success: true,
      message: "Invitation accepted successfully",
    });
  } catch (err) {
    const denied = apiErrorResponse(err);
    if (denied) return denied;
    if (err instanceof EmailConflictError) {
      return NextResponse.json({ error: err.message }, { status: 409 });
    }
    logger.error("Error accepting invitation", { error: err });
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
