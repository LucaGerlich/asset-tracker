import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { apiErrorResponse } from "@/lib/errors";
import { createAuditLog, AUDIT_ACTIONS } from "@/lib/audit-log";
import { randomUUID } from "crypto";
import { logger } from "@/lib/logger";
import { recordSuccessfulLogin } from "@/lib/account-lockout";
import { getOrganizationContext } from "@/lib/organization-context";
import { ANONYMIZED_EMAIL_DOMAIN } from "@/lib/user-status";
import { cancelOpenBookings } from "@/lib/request-items";
import { clearCache } from "@/lib/cache";
import {
  erasePersonalData,
  findErasureMentions,
} from "@/lib/personal-data-erasure";
import { findHoldings } from "@/lib/user-holdings";
import { anonymizeUserSchema, validateBody } from "@/lib/validation";

/** One write per row that names the person: more than the default 5s. */
const ERASURE_TRANSACTION = { maxWait: 10_000, timeout: 120_000 };

const NAMESAKE_NOTICE =
  "Another person here has the same name, or a longer one that contains it, so in free text only the email address was removed, except in entries linked to this account.";

interface RouteParams {
  params: Promise<{ userId: string }>;
}

/**
 * POST /api/admin/gdpr/anonymize/[userId]
 * Anonymize a user's personal data (right to be forgotten).
 * Uses a transaction to atomically update all relevant records.
 */
export async function POST(req: Request, { params }: RouteParams) {
  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    const adminUser = await requireApiAdmin();
    await requireWritableOrg(adminUser);
    const { userId } = await params;

    // Verify the user exists
    const targetUser = await prisma.user.findUnique({
      where: { userid: userId },
      select: {
        userid: true,
        firstname: true,
        lastname: true,
        email: true,
        username: true,
        isadmin: true,
        organizationId: true,
      },
    });

    if (!targetUser) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Verify target user belongs to admin's organization. A caller without an
    // organization is refused so it cannot act on other organization-less users.
    const orgContext = await getOrganizationContext();
    const orgId = orgContext?.organization?.id;
    if (!orgId) {
      return NextResponse.json(
        { error: "An organization is required to anonymize users." },
        { status: 403 },
      );
    }
    if (orgId !== targetUser.organizationId) {
      return NextResponse.json({ error: "User not found" }, { status: 404 });
    }

    // Prevent anonymizing admin users without explicit confirmation
    if (targetUser.isadmin) {
      return NextResponse.json(
        {
          error: "Cannot anonymize admin users. Remove admin privileges first.",
        },
        { status: 400 },
      );
    }

    // Prevent self-anonymization
    if (adminUser.id === userId) {
      return NextResponse.json(
        { error: "Cannot anonymize your own account." },
        { status: 400 },
      );
    }

    // The body is optional: without it nothing is confirmed.
    const body = validateBody(
      anonymizeUserSchema,
      await req.json().catch(() => ({})),
    );
    if (body instanceof NextResponse) return body;

    // Removing the name does not take anything back, so whoever held it could
    // no longer be found afterwards.
    const holdings = body.confirmHoldings ? [] : await findHoldings(userId);
    if (holdings.length > 0) {
      return NextResponse.json(
        {
          error:
            "This user still holds items or has open requests. Return them first, or confirm the removal.",
          holdings,
        },
        { status: 409 },
      );
    }

    const anonymizedEmail = `deleted-${randomUUID()}@${ANONYMIZED_EMAIL_DOMAIN}`;

    const mentions = await findErasureMentions({
      userId,
      organizationId: orgId,
      email: targetUser.email,
      firstname: targetUser.firstname,
      lastname: targetUser.lastname,
      username: targetUser.username,
    });

    await prisma.$transaction(async (tx) => {
      // Removals of one organization run one after the other: each rewrites
      // whole texts, which can name several people.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${orgId}))`;

      // 1. Anonymize the user record
      await tx.user.update({
        where: { userid: userId },
        data: {
          firstname: "[Deleted]",
          lastname: "User",
          email: anonymizedEmail,
          username: null,
          // End the account: it can no longer sign in by any route.
          isActive: false,
          password: null,
          twoFactorEnabled: false,
          lan: null,
          image: null,
          emailVerified: false,
          // Detach from any directory so a re-sync cannot match this row.
          externalId: null,
          ldapDN: null,
          scimProviderId: null,
        },
      });

      // Pending set-password links (keyed by user id) and reset links (keyed
      // by the address, as stored or lowercased) must not outlive the account.
      await tx.verification.deleteMany({
        where: {
          identifier: {
            in: [
              `set-password:${userId}`,
              ...new Set(
                [targetUser.email, targetUser.email?.toLowerCase()].filter(
                  (identifier): identifier is string => Boolean(identifier),
                ),
              ),
            ],
          },
        },
      });

      await tx.sessions.deleteMany({ where: { userId } });
      await tx.accounts.deleteMany({ where: { userId } });
      await tx.userRole.deleteMany({ where: { userId } });
      await tx.twoFactor.deleteMany({ where: { userId } });
      await tx.apiKey.updateMany({
        where: { userId },
        data: { isActive: false },
      });

      await cancelOpenBookings(tx, userId, orgId);

      await erasePersonalData(tx, mentions);
    }, ERASURE_TRANSACTION);

    // Names were changed in records of many kinds, so every cached list is stale.
    await clearCache();

    // Lockout rows live in a raw-SQL table outside the Prisma models, so they
    // are cleared right after the transaction. They are keyed by the sign-in
    // identifier the user typed, so clear every spelling of the old address
    // and the old username.
    const lockoutKeys = new Set(
      [
        targetUser.email,
        targetUser.email?.toLowerCase(),
        targetUser.username,
        targetUser.username?.toLowerCase(),
      ].filter((key): key is string => Boolean(key)),
    );
    await Promise.all(
      [...lockoutKeys].map((key) => recordSuccessfulLogin(key)),
    );

    // Create an audit log entry for the anonymization action itself
    await createAuditLog({
      userId: adminUser.id || null,
      action: AUDIT_ACTIONS.DELETE,
      entity: "gdpr",
      entityId: userId,
      details: {
        type: "user_anonymization",
        targetUserId: userId,
        anonymizedEmail,
      },
    });

    return NextResponse.json({
      success: true,
      message: `User ${userId} has been anonymized.`,
      ...(mentions.subject.namesake ? { notice: NAMESAKE_NOTICE } : {}),
    });
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("POST /api/admin/gdpr/anonymize/[userId] error", { error });
    return NextResponse.json(
      { error: "Failed to anonymize user data" },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
