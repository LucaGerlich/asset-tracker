/**
 * SCIM 2.0 (RFC 7644) utilities
 *
 * Provides bearer token authentication and user schema mapping
 * between SCIM User resources and our Prisma user model.
 */

import prisma from "@/lib/prisma";
import { decrypt } from "@/lib/encryption";
import { EmailConflictError } from "@/lib/email-ownership";
import { isCloudMode } from "@/lib/deployment-mode";
import { allowsFeature } from "@/lib/entitlements-shared";
import { ForbiddenError } from "@/lib/errors";
import { getOrgAccess } from "@/lib/org-access";
import { logger } from "@/lib/logger";
import { NextResponse } from "next/server";
import crypto from "crypto";
import { hashToken } from "@/lib/token-hash";

/**
 * Hashed rows are tagged so the legacy plaintext comparison can never accept a
 * leaked digest as a bearer token (a legacy token could itself be 64 hex chars).
 */
const HASHED_TOKEN_PREFIX = "sha256:";

export function scimTokenDigest(token: string): string {
  return `${HASHED_TOKEN_PREFIX}${hashToken(token)}`;
}

export interface ScimAuthResult {
  organizationId: string;
}

function scimForbidden(detail: string): NextResponse {
  return NextResponse.json(scimError(detail, 403), {
    status: 403,
    headers: scimHeaders(),
  });
}

/**
 * SCIM authenticates by token, not session, so the rules the session guards
 * enforce are applied here instead, from one read of the token's
 * organization: a locked-out org is denied entirely, a read-only org may still
 * read (GET) but not provision, and an org without the scim entitlement is
 * denied.
 */
export async function authorizeScimOrg(
  organizationId: string,
  method: string,
): Promise<NextResponse | ScimAuthResult> {
  const access = await getOrgAccess(organizationId);
  if (
    access.status === "locked_out" ||
    (access.status === "read_only" && method !== "GET")
  ) {
    return scimForbidden("Organization suspended");
  }
  if (!allowsFeature(access.entitlements, "scim")) {
    return scimForbidden("SCIM is not available for your organization");
  }
  return { organizationId };
}

/**
 * Validate SCIM bearer token from Authorization header.
 * Tokens are stored per-org in the scim_tokens table.
 * Returns the matched organization ID on success, or a NextResponse error
 * (401 for a bad token, 403 when the token's organization is suspended or has
 * no SCIM entitlement).
 */
export async function authenticateScim(
  req: Request,
): Promise<NextResponse | ScimAuthResult> {
  const authHeader = req.headers.get("authorization");

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return NextResponse.json(scimError("Unauthorized", 401), {
      status: 401,
      headers: scimHeaders(),
    });
  }

  const token = authHeader.slice(7);

  // Tokens are stored as a SHA-256 digest: hash the presented token and match it.
  const hashedMatch = await prisma.scimToken.findFirst({
    where: { token: scimTokenDigest(token) },
    select: { id: true, organizationId: true },
  });
  if (hashedMatch) {
    return authorizeScimOrg(hashedMatch.organizationId, req.method);
  }

  // Legacy rows hold the plaintext token: compare with timing-safe equality
  // and rewrite the row to its digest on first use.
  const scimTokens = await prisma.scimToken.findMany({
    select: { id: true, token: true, organizationId: true },
  });

  if (scimTokens.length === 0) {
    // The legacy global token maps to the first organization found, so a
    // multi-tenant cloud deployment never accepts it.
    if (isCloudMode()) {
      return NextResponse.json(scimError("Invalid bearer token", 401), {
        status: 401,
        headers: scimHeaders(),
      });
    }

    // Fall back to legacy global token in system_settings
    const legacyRow = await prisma.system_settings.findUnique({
      where: { settingKey: "scim.bearerToken" },
    });

    if (!legacyRow?.settingValue) {
      return NextResponse.json(scimError("SCIM is not configured", 403), {
        status: 403,
        headers: scimHeaders(),
      });
    }

    const storedToken = legacyRow.isEncrypted
      ? decrypt(legacyRow.settingValue)
      : legacyRow.settingValue;

    const tokenBuf = Buffer.from(token);
    const storedBuf = Buffer.from(storedToken);
    if (
      tokenBuf.length !== storedBuf.length ||
      !crypto.timingSafeEqual(tokenBuf, storedBuf)
    ) {
      return NextResponse.json(scimError("Invalid bearer token", 401), {
        status: 401,
        headers: scimHeaders(),
      });
    }

    // Legacy token — find the first org as fallback
    const firstOrg = await prisma.organization.findFirst({
      select: { id: true },
    });
    if (!firstOrg) {
      return NextResponse.json(scimError("No organization found", 500), {
        status: 500,
        headers: scimHeaders(),
      });
    }
    return authorizeScimOrg(firstOrg.id, req.method);
  }

  const tokenBuf = Buffer.from(token);
  for (const record of scimTokens) {
    if (record.token.startsWith(HASHED_TOKEN_PREFIX)) continue;
    const storedBuf = Buffer.from(record.token);
    if (
      tokenBuf.length === storedBuf.length &&
      crypto.timingSafeEqual(tokenBuf, storedBuf)
    ) {
      await prisma.scimToken
        .update({
          where: { id: record.id },
          data: { token: scimTokenDigest(token) },
        })
        .catch((error: unknown) => {
          logger.warn("Failed to hash legacy SCIM token", { error });
        });
      return authorizeScimOrg(record.organizationId, req.method);
    }
  }

  return NextResponse.json(scimError("Invalid bearer token", 401), {
    status: 401,
    headers: scimHeaders(),
  });
}

export function scimHeaders(): Record<string, string> {
  return { "Content-Type": "application/scim+json" };
}

export function scimError(
  detail: string,
  status: number,
  scimType?: string,
): Record<string, unknown> {
  return {
    schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
    detail,
    status,
    ...(scimType ? { scimType } : {}),
  };
}

/** The one comparison a list filter may hold, by attribute. */
const SCIM_FILTER =
  /^\s*(userName|externalId|emails(?:\.value|\[type eq "work"\]\.value)?)\s+eq\s+"([^"]*)"\s*$/i;

const SCIM_FILTER_COLUMNS: Record<string, string> = {
  username: "username",
  externalid: "externalId",
};

/** The user condition of a list filter, or null when it is not supported. */
export function scimFilterWhere(filter: string): Record<string, string> | null {
  const match = SCIM_FILTER.exec(filter);
  if (!match) return null;
  const [, attribute, value] = match;
  return {
    [SCIM_FILTER_COLUMNS[attribute.toLowerCase()] ?? "email"]: value,
  };
}

/**
 * Map an email-ownership rejection (assertEmailAssignable) to a SCIM error
 * response: 409 for an address another user holds, 403 for a reserved
 * (super-admin) address. Returns null for anything else, so the caller keeps
 * its generic 500 handling.
 */
export function scimEmailRejection(error: unknown): NextResponse | null {
  if (error instanceof EmailConflictError) {
    return NextResponse.json(scimError(error.message, 409), {
      status: 409,
      headers: scimHeaders(),
    });
  }
  if (error instanceof ForbiddenError) {
    return NextResponse.json(scimError(error.message, 403), {
      status: 403,
      headers: scimHeaders(),
    });
  }
  return null;
}

export interface ScimUser {
  schemas: string[];
  id: string;
  externalId?: string;
  userName: string;
  name: {
    givenName: string;
    familyName: string;
  };
  emails: Array<{ value: string; primary: boolean; type: string }>;
  active: boolean;
  meta: {
    resourceType: string;
    created: string;
    lastModified: string;
    location: string;
  };
}

export function userToScim(
  user: {
    userid: string;
    username: string | null;
    firstname: string;
    lastname: string;
    email: string | null;
    isActive: boolean;
    externalId: string | null;
    creation_date: Date;
    change_date: Date | null;
  },
  baseUrl: string,
): ScimUser {
  return {
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
    id: user.userid,
    externalId: user.externalId || undefined,
    userName: user.username || user.email || user.userid,
    name: {
      givenName: user.firstname,
      familyName: user.lastname,
    },
    emails: user.email
      ? [{ value: user.email, primary: true, type: "work" }]
      : [],
    active: user.isActive,
    meta: {
      resourceType: "User",
      created: user.creation_date.toISOString(),
      lastModified: (user.change_date || user.creation_date).toISOString(),
      location: `${baseUrl}/api/scim/v2/Users/${user.userid}`,
    },
  };
}

export function scimListResponse(
  resources: ScimUser[],
  totalResults: number,
  startIndex: number,
): Record<string, unknown> {
  return {
    schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
    totalResults,
    itemsPerPage: resources.length,
    startIndex,
    Resources: resources,
  };
}
