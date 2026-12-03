import prisma from "../../../../lib/prisma";
import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import {
  requirePermission,
  isAdminActor,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import {
  assertEmailAssignable,
  EmailConflictError,
} from "@/lib/email-ownership";
import { isSuperAdmin } from "@/lib/super-admin";
import { getOrganizationContext } from "@/lib/organization-context";
import { hashPassword } from "@/lib/auth-utils";
import { createUserSchema } from "@/lib/validation";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";
import { triggerWebhook } from "@/lib/webhooks";
import { notifyIntegrations } from "@/lib/integrations/slack-teams";
import { checkUserLimit } from "@/lib/tenant-limits";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { sendSetPasswordLink } from "@/lib/magic-link";
import crypto from "crypto";
import { logger, logCatchError } from "@/lib/logger";
import { getBaseUrl } from "@/lib/url";

// POST /api/user/addUser
export async function POST(request) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    // Require user:create permission
    const admin = await requirePermission("user:create");
    await requireWritableOrg(admin);

    const limitCheck = await checkUserLimit();
    if (!limitCheck.allowed) {
      return NextResponse.json(
        {
          error: `User limit reached (${limitCheck.current}/${limitCheck.max}). Upgrade your plan to add more users.`,
        },
        { status: 403 },
      );
    }

    const body = await request.json();

    const validationResult = createUserSchema.safeParse(body);
    if (!validationResult.success) {
      return NextResponse.json(
        {
          error: "Validation failed",
          details: validationResult.error.issues.map((i) => i.message),
        },
        { status: 400 },
      );
    }

    const {
      username,
      isadmin = false,
      canrequest = true,
      lastname,
      firstname,
      email: requestedEmail,
      lan,
      password,
      passwordMode = "manual",
      accessExpiresAt,
    } = validationResult.data;

    // Creating an administrator takes an administrator's own session, not just
    // the user:create permission or an admin's API key.
    if (isadmin && !isAdminActor(admin)) {
      return NextResponse.json(
        { error: "Only administrators can create administrators" },
        { status: 403 },
      );
    }

    // Reject reserved and already-used addresses; from here on `email` is the
    // normalised form that gets stored and used for invitations.
    const email = requestedEmail
      ? await assertEmailAssignable(requestedEmail, {
          callerIsSuperAdmin:
            admin.apiKeyId === undefined && (await isSuperAdmin(admin)),
        })
      : requestedEmail;

    // Modes that need email
    if (passwordMode !== "manual" && !email) {
      return NextResponse.json(
        { error: "Email is required for this password mode" },
        { status: 400 },
      );
    }

    // Generate password if needed
    let finalPassword = password;
    let generatedPassword: string | null = null;
    if (passwordMode === "generate") {
      const chars =
        "abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%&*";
      generatedPassword = Array.from(crypto.getRandomValues(new Uint8Array(16)))
        .map((b) => chars[b % chars.length])
        .join("");
      finalPassword = generatedPassword;
    }

    // Hash password (skip for invite-only)
    const hashedPassword = finalPassword
      ? await hashPassword(finalPassword)
      : null;

    const orgContext = await getOrganizationContext();

    // Create the user, its credential account, and (for invites) the team
    // invitation atomically. Otherwise a failure after user.create leaves a
    // user with no way to authenticate.
    const inviteToken =
      passwordMode === "invite" && email && orgContext?.organization?.id
        ? crypto.randomUUID()
        : null;

    const created = await prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: {
          username: username ?? null,
          isadmin: Boolean(isadmin),
          canrequest: Boolean(canrequest),
          lastname,
          firstname,
          email: email ?? null,
          lan: lan ?? null,
          password: hashedPassword,
          creation_date: new Date(),
          organizationId: orgContext?.organization?.id || null,
          accessExpiresAt: accessExpiresAt ? new Date(accessExpiresAt) : null,
        } as Prisma.userUncheckedCreateInput,
      });

      if (hashedPassword) {
        await tx.accounts.upsert({
          where: {
            providerId_accountId: {
              providerId: "credential",
              accountId: user.userid,
            },
          },
          update: { password: hashedPassword },
          create: {
            userId: user.userid,
            providerId: "credential",
            accountId: user.userid,
            password: hashedPassword,
          },
        });
      }

      if (inviteToken && orgContext?.organization?.id && email) {
        const expiresAt = new Date();
        expiresAt.setDate(expiresAt.getDate() + 7);

        await tx.teamInvitation.create({
          data: {
            email: email.toLowerCase(),
            organizationId: orgContext.organization.id,
            invitedBy: admin.id!,
            token: inviteToken,
            status: "pending",
            expiresAt,
          },
        });
      }

      return user;
    });

    // Send magic link for generate/manual modes (if email exists)
    let magicLinkSent = false;
    if (passwordMode !== "invite" && email) {
      magicLinkSent = await sendSetPasswordLink({
        userId: created.userid,
        email,
        userName: `${firstname} ${lastname}`.trim(),
        organizationName: orgContext?.organization?.name,
      });
    }

    // For invite mode, send the invitation email (the row was created above).
    if (
      inviteToken &&
      passwordMode === "invite" &&
      email &&
      orgContext?.organization
    ) {
      // Send invitation email
      try {
        const { renderTemplate, renderTextTemplate, emailTemplates } =
          await import("@/lib/email/templates");
        const { sendEmail } = await import("@/lib/email/service");
        const baseUrl = getBaseUrl();
        const inviteUrl = `${baseUrl}/invite/${inviteToken}`;

        const subject = renderTextTemplate(
          emailTemplates.teamInvitation.subject,
          {
            organizationName: orgContext.organization.name,
          },
        );
        const html = renderTemplate(emailTemplates.teamInvitation.html, {
          inviterName:
            `${admin.firstname || ""} ${admin.lastname || ""}`.trim() ||
            "Admin",
          organizationName: orgContext.organization.name,
          inviteUrl,
        });
        await sendEmail({ to: email.toLowerCase(), subject, html });
        magicLinkSent = true;
      } catch (emailError) {
        logger.warn("Failed to send invitation email during user creation", {
          error: emailError,
        });
      }
    }

    await createAuditLog({
      userId: admin.id,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.USER,
      entityId: created.userid,
      details: {
        username: created.username,
        isadmin: created.isadmin,
        canrequest: created.canrequest,
        passwordMode,
      },
    });

    triggerWebhook(
      "user.created",
      { userId: created.userid, email: created.email },
      created.organizationId,
    ).catch(() => {});
    notifyIntegrations("user.created", {
      email: created.email,
    }).catch(logCatchError("Integration notification failed"));

    await invalidateCacheByPrefix("users").catch(() => {});
    await invalidateCacheByPrefix("user_count").catch(() => {});

    const { password: _, ...userWithoutPassword } = created;

    return NextResponse.json(
      {
        ...userWithoutPassword,
        ...(generatedPassword && { generatedPassword }),
        magicLinkSent,
      },
      { status: 201 },
    );
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    if (error instanceof EmailConflictError) {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    logger.error("POST /api/user/addUser error", { error });

    if (error instanceof Object && "code" in error && error.code === "P2002") {
      return NextResponse.json(
        {
          error: "A user with this username or email already exists",
        },
        { status: 409 },
      );
    }

    return NextResponse.json(
      { error: "Failed to create user" },
      { status: 500 },
    );
  }
}
