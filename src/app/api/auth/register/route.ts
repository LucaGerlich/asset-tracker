import { NextResponse } from "next/server";
import { z } from "zod";
import { usernameSchema } from "@/lib/username";
import prisma from "@/lib/prisma";
import { hashPassword } from "@/lib/auth-utils";
import { randomBytes } from "crypto";
import {
  checkRateLimit,
  getClientIP,
  createRateLimitResponse,
} from "@/lib/rate-limit";
import { requireNotDemoMode } from "@/lib/api-auth";
import { createOrganizationWithFirstAdmin } from "@/lib/organization-creation";
import type { CreateOrganizationInput } from "@/lib/organizations";
import { isCloudMode } from "@/lib/deployment-mode";
import { isSelfRegistrationOpen } from "@/lib/self-registration";
import { getSelfHostedPolicy } from "@/lib/self-hosted-policy";
import {
  isLegacyBillingActive,
  legacyPlanToEntitlements,
} from "@/lib/legacy-billing";
import { isPublicSignupEnabled } from "@/lib/signup";
import { logger } from "@/lib/logger";
import { dbText } from "@/lib/validation";
import { apiErrorResponse, ForbiddenError } from "@/lib/errors";
import {
  assertEmailAssignable,
  EmailConflictError,
} from "@/lib/email-ownership";

const registerSchema = z.object({
  firstname: dbText.min(1, "First name is required").max(100),
  lastname: dbText.min(1, "Last name is required").max(100),
  email: z.string().email("Invalid email address"),
  organization: dbText.min(1, "Organization name is required").max(100),
  username: usernameSchema,
  password: z
    .string()
    .min(12, "Password must be at least 12 characters")
    .max(128),
});

function generateSlug(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/[\s]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  const suffix = randomBytes(3).toString("hex");
  return `${base}-${suffix}`.slice(0, 50);
}

export async function POST(req: Request) {
  // Public sign-up is closed unless explicitly enabled. Answer before anything
  // else (no rate-limit bookkeeping, no body parsing) as if the route did not
  // exist.
  if (!isPublicSignupEnabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  try {
    const demoBlock = requireNotDemoMode();
    if (demoBlock) return demoBlock;

    // Super-admin switch (system settings). Outside cloud mode a missing value
    // keeps sign-up open and only an explicit "false" closes it. In cloud mode
    // (invite-only pilot) sign-up stays closed until the switch is "true".
    const selfRegistration = await prisma.system_settings.findUnique({
      where: { settingKey: "allow_self_registration" },
      select: { settingValue: true },
    });
    const selfRegistrationOpen = isSelfRegistrationOpen(
      selfRegistration?.settingValue,
      isCloudMode(),
    );
    if (!selfRegistrationOpen) {
      return NextResponse.json(
        {
          message:
            "Self-registration is disabled. Ask an administrator for an invitation.",
        },
        { status: 403 },
      );
    }

    // Rate limit: 5 registrations per hour per IP
    const ip = getClientIP(req);
    const rl = await checkRateLimit(`register:${ip}`, {
      maxRequests: 5,
      windowMs: 60 * 60 * 1000,
    });
    if (!rl.success) {
      return createRateLimitResponse(
        rl,
        "Too many registration attempts. Please try again later.",
      );
    }

    const body = await req.json();

    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      const firstError = parsed.error.issues[0];
      return NextResponse.json(
        { message: firstError.message },
        { status: 400 },
      );
    }

    const { firstname, lastname, email, organization, username, password } =
      parsed.data;

    const existingUser = await prisma.user.findFirst({
      where: {
        OR: [{ username: username }, { email: email.toLowerCase().trim() }],
      },
    });

    if (existingUser) {
      const conflict =
        existingUser.username === username ? "Username" : "Email";
      return NextResponse.json(
        { message: `${conflict} is already taken.` },
        { status: 409 },
      );
    }

    // Public sign-up can never take a reserved (super-admin) address or one
    // that differs from an existing user's only by case. Both answer exactly
    // like a taken address, so the response does not reveal which emails are
    // reserved. Checked before the organization is created to avoid orphans.
    let normalizedEmail: string;
    try {
      normalizedEmail = await assertEmailAssignable(email, {
        callerIsSuperAdmin: false,
      });
    } catch (emailError) {
      if (
        emailError instanceof EmailConflictError ||
        emailError instanceof ForbiddenError
      ) {
        return NextResponse.json(
          { message: "Email is already taken." },
          { status: 409 },
        );
      }
      throw emailError;
    }

    const hashedPassword = await hashPassword(password);

    // Cloud mode with legacy billing: 14-day Professional trial, recorded in
    // the legacy columns and in entitlements. Cloud mode without legacy
    // billing: no trial, the helper stores NEW_ORG_ENTITLEMENTS and the control
    // plane decides. Otherwise the stored limits follow the self-hosted policy
    // (-1 means unlimited).
    const planData: Pick<CreateOrganizationInput, "legacy" | "entitlements"> =
      !isCloudMode()
        ? {
            legacy: {
              maxAssets: getSelfHostedPolicy().entitlements.maxAssets ?? -1,
              maxUsers: getSelfHostedPolicy().entitlements.maxUsers ?? -1,
            },
          }
        : isLegacyBillingActive()
          ? {
              legacy: {
                plan: "professional",
                trialEndsAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
                maxAssets: 5000,
                maxUsers: 25,
              },
              entitlements: legacyPlanToEntitlements("professional", 5000, 25),
            }
          : {};

    await createOrganizationWithFirstAdmin({
      organization: {
        name: organization,
        slug: generateSlug(organization),
        ...planData,
      },
      admin: {
        firstname,
        lastname,
        email: normalizedEmail,
        username,
        passwordHash: hashedPassword,
      },
    });

    return NextResponse.json(
      { message: "Registration successful" },
      { status: 201 },
    );
  } catch (error) {
    const denied = apiErrorResponse(error);
    if (denied) return denied;
    logger.error("POST /api/auth/register error", { error });
    return NextResponse.json(
      { message: "An unexpected error occurred. Please try again later." },
      { status: 500 },
    );
  }
}

export const dynamic = "force-dynamic";
// The org.created delivery runs after the response: 3 attempts of 5 s plus pauses.
export const maxDuration = 30;
