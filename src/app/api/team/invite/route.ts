import { NextRequest, NextResponse } from "next/server";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import prisma from "@/lib/prisma";
import crypto from "crypto";
import { sendEmail } from "@/lib/email/service";
import {
  emailTemplates,
  renderTemplate,
  renderTextTemplate,
} from "@/lib/email/templates";
import { checkUserLimit } from "@/lib/tenant-limits";
import { logger } from "@/lib/logger";
import { getBaseUrl } from "@/lib/url";
import { createAuditLog, AUDIT_ACTIONS, AUDIT_ENTITIES } from "@/lib/audit-log";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAdmin();
    await requireWritableOrg(user);

    if (!user.id || !user.organizationId) {
      return NextResponse.json(
        { error: "Missing user or organization context" },
        { status: 400 },
      );
    }

    const body = await request.json();
    const { email, roleId } = body as { email: string; roleId?: string };

    if (!email || typeof email !== "string") {
      return NextResponse.json({ error: "Email is required" }, { status: 400 });
    }

    // An invitation can only grant a role of the inviter's own organization or
    // a global one; otherwise an admin could hand out another tenant's role.
    if (roleId) {
      const role =
        typeof roleId === "string"
          ? await prisma.role.findFirst({
              where: {
                id: roleId,
                OR: [
                  { organizationId: user.organizationId },
                  { organizationId: null },
                ],
              },
            })
          : null;
      if (!role) {
        return NextResponse.json(
          { error: "Role not found in your organization" },
          { status: 400 },
        );
      }
    }

    const existingInvitation = await prisma.teamInvitation.findFirst({
      where: {
        email: email.toLowerCase(),
        organizationId: user.organizationId,
        status: "pending",
      },
    });

    if (existingInvitation) {
      return NextResponse.json(
        { error: "A pending invitation already exists for this email address" },
        { status: 409 },
      );
    }

    const limitCheck = await checkUserLimit(user.organizationId);
    if (!limitCheck.allowed) {
      return NextResponse.json(
        {
          error: `User limit reached (${limitCheck.current}/${limitCheck.max}). Upgrade your plan to invite more users.`,
        },
        { status: 403 },
      );
    }

    // Generate unique token and set 7-day expiry
    const token = crypto.randomUUID();
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 7);

    const invitation = await prisma.teamInvitation.create({
      data: {
        email: email.toLowerCase(),
        organizationId: user.organizationId,
        roleId: roleId || null,
        invitedBy: user.id,
        token,
        status: "pending",
        expiresAt,
      },
      include: {
        organization: { select: { name: true } },
        role: { select: { name: true } },
        inviter: { select: { firstname: true, lastname: true } },
      },
    });

    await createAuditLog({
      userId: user.id,
      action: AUDIT_ACTIONS.CREATE,
      entity: AUDIT_ENTITIES.TEAM_INVITATION,
      entityId: invitation.id,
      details: {
        invitationId: invitation.id,
        role: invitation.role?.name ?? null,
      },
    });

    // Try to send invitation email
    try {
      const baseUrl = getBaseUrl();
      const inviteUrl = `${baseUrl}/invite/${token}`;
      const inviterName =
        `${invitation.inviter.firstname} ${invitation.inviter.lastname}`.trim();

      const subject = renderTextTemplate(
        emailTemplates.teamInvitation.subject,
        {
          organizationName: invitation.organization.name,
        },
      );
      const html = renderTemplate(emailTemplates.teamInvitation.html, {
        inviterName,
        organizationName: invitation.organization.name,
        inviteUrl,
      });

      const result = await sendEmail({
        to: email.toLowerCase(),
        subject,
        html,
      });

      if (!result.success) {
        logger.warn("Failed to send invitation email", { error: result.error });
      }
    } catch (emailError) {
      logger.warn("Failed to send invitation email", { error: emailError });
    }

    // Never expose the token in the API response — it should only travel via email.
    const { token: _token, ...safeInvitation } = invitation;
    return NextResponse.json(safeInvitation, { status: 201 });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error creating invitation", { error });
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export async function PUT(request: NextRequest) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const user = await requireApiAdmin();
    await requireWritableOrg(user);

    if (!user.organizationId) {
      return NextResponse.json(
        { error: "Missing organization context" },
        { status: 400 },
      );
    }

    const body = await request.json();
    const { id, status } = body as { id: string; status: string };

    const allowedStatuses = ["cancelled", "revoked"];
    if (!id || !status || !allowedStatuses.includes(status)) {
      return NextResponse.json(
        {
          error:
            !id || !status
              ? "Invitation ID and status are required"
              : `Status must be one of: ${allowedStatuses.join(", ")}`,
        },
        { status: 400 },
      );
    }

    // Verify invitation belongs to the same organization
    const invitation = await prisma.teamInvitation.findFirst({
      where: {
        id,
        organizationId: user.organizationId,
      },
    });

    if (!invitation) {
      return NextResponse.json(
        { error: "Invitation not found" },
        { status: 404 },
      );
    }

    if (invitation.status !== "pending") {
      return NextResponse.json(
        { error: "Only pending invitations can be updated" },
        { status: 400 },
      );
    }

    const { token: _token, ...updated } = await prisma.teamInvitation.update({
      where: { id },
      data: { status },
    });

    await createAuditLog({
      userId: user.id,
      action: AUDIT_ACTIONS.UPDATE,
      entity: AUDIT_ENTITIES.TEAM_INVITATION,
      entityId: id,
      details: { event: status, invitationId: id },
    });

    return NextResponse.json(updated);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error updating invitation", { error });
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export async function GET() {
  try {
    const user = await requireApiAdmin();

    if (!user.organizationId) {
      return NextResponse.json(
        { error: "Missing organization context" },
        { status: 400 },
      );
    }

    const invitations = await prisma.teamInvitation.findMany({
      where: {
        organizationId: user.organizationId,
      },
      orderBy: {
        createdAt: "desc",
      },
      // The token is never listed: it only travels in the invitation email.
      select: {
        id: true,
        email: true,
        status: true,
        roleId: true,
        expiresAt: true,
        acceptedAt: true,
        createdAt: true,
        inviter: { select: { firstname: true, lastname: true } },
        role: { select: { name: true } },
      },
    });

    return NextResponse.json(invitations);
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("Error fetching invitations", { error });
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
