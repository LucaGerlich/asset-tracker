import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { NextResponse } from "next/server";
import {
  hasPermission,
  hasAnyPermission,
  getUserPermissions,
  type Permission,
} from "./rbac";
import prisma from "./prisma";
import { apiKeyFromHeaders } from "./api-key-header";
import { validateApiKey } from "./api-keys";
import type { OrgStatus } from "./org-suspension";
import { orgAccessSelect, resolveOrgAccess } from "./org-access";
import { isCloudMode } from "./deployment-mode";
import { getSelfHostedPolicy } from "./self-hosted-policy";
import { getEffectiveEntitlements } from "./entitlements";
import {
  allowsFeature,
  type Entitlements,
  type GatedFeature,
} from "./entitlements-shared";
import { EntitlementError, ForbiddenError, UnauthorizedError } from "./errors";
import { isSuperAdmin } from "./super-admin";
import { mayUseAccount } from "./user-status";

/**
 * Block mutating operations in demo mode.
 * Returns a 403 response if DEMO_MODE is enabled, null otherwise.
 */
export function requireNotDemoMode() {
  if (process.env.DEMO_MODE === "true") {
    return NextResponse.json(
      { error: "This action is disabled in demo mode" },
      { status: 403 },
    );
  }
  return null;
}

export interface AuthUser {
  id?: string;
  isAdmin?: boolean;
  canRequest?: boolean;
  name?: string | null;
  email?: string | null;
  username?: string;
  firstname?: string;
  lastname?: string;
  organizationId?: string;
  /** The department this user belongs to (null if unassigned) */
  departmentId?: string | null;
  /** Set when authenticated via API key instead of session */
  apiKeyId?: string;
  /** Scopes granted to the API key (undefined for session auth) */
  apiKeyScopes?: string[];
  /** Suspension state of the user's organization, loaded with the user */
  orgStatus: OrgStatus;
  /** Entitlements of the user's organization, loaded with the user (optional so hand-built users keep compiling) */
  entitlements?: Entitlements;
}

/**
 * Authenticate via API key.
 * Returns an AuthUser or null if the key is invalid.
 */
async function authenticateWithApiKey(
  apiKey: string,
): Promise<AuthUser | null> {
  const record = await validateApiKey(apiKey);
  if (!record) return null;

  const dbUser = record.user;
  if (!dbUser || !mayUseAccount(dbUser)) return null;

  const access = resolveOrgAccess(
    dbUser.organization ?? null,
    dbUser.organizationId ?? null,
  );

  return {
    id: dbUser.userid,
    name: `${dbUser.firstname} ${dbUser.lastname}`,
    email: dbUser.email,
    username: dbUser.username || undefined,
    firstname: dbUser.firstname,
    lastname: dbUser.lastname,
    isAdmin: dbUser.isadmin,
    canRequest: dbUser.canrequest,
    organizationId: dbUser.organizationId || undefined,
    departmentId: dbUser.departmentId,
    orgStatus: access.status,
    entitlements: access.entitlements,
    apiKeyId: record.id,
    apiKeyScopes: record.scopes,
  };
}

/**
 * Get authenticated user from session or API key.
 * First checks for an API key in the Authorization header (Bearer at_...),
 * then falls back to BetterAuth session authentication.
 */
export async function getAuthUser(): Promise<AuthUser> {
  // Try API key authentication first
  const apiKey = apiKeyFromHeaders(await headers());
  if (apiKey) {
    const user = await authenticateWithApiKey(apiKey);
    if (!user) {
      throw new UnauthorizedError();
    }
    // Use-time gate: a key works only while its organization is entitled to
    // API keys. A locked organization is skipped here so the guards answer
    // org_locked. Browser sessions are never gated, which keeps the key list
    // and key deletion reachable in the admin UI after a revocation.
    if (user.orgStatus !== "locked_out") {
      await requireFeature(user, "api_keys");
    }
    return user;
  }

  // Fall back to session authentication
  const session = await auth.api.getSession({
    headers: await headers(),
  });

  if (!session || !session.user) {
    throw new UnauthorizedError();
  }

  const dbUser = await prisma.user.findUnique({
    where: { userid: session.user.id },
    select: {
      userid: true,
      username: true,
      firstname: true,
      lastname: true,
      email: true,
      isadmin: true,
      canrequest: true,
      organizationId: true,
      departmentId: true,
      isActive: true,
      accessExpiresAt: true,
      organization: { select: orgAccessSelect },
    },
  });

  if (!dbUser || !mayUseAccount(dbUser)) {
    throw new UnauthorizedError();
  }

  const access = resolveOrgAccess(
    dbUser.organization ?? null,
    dbUser.organizationId ?? null,
  );

  return {
    id: dbUser.userid,
    name: `${dbUser.firstname} ${dbUser.lastname}`,
    email: dbUser.email,
    username: dbUser.username || undefined,
    firstname: dbUser.firstname,
    lastname: dbUser.lastname,
    isAdmin: dbUser.isadmin,
    canRequest: dbUser.canrequest,
    organizationId: dbUser.organizationId || undefined,
    departmentId: dbUser.departmentId,
    orgStatus: access.status,
    entitlements: access.entitlements,
  };
}

/**
 * Refuse API-key callers on endpoints that carry no permission a key scope
 * could name. Session callers pass unchanged.
 */
export function rejectApiKey(user: AuthUser): void {
  if (user.apiKeyId !== undefined) {
    throw new ForbiddenError(
      "api_key_scope",
      "API keys cannot access this endpoint",
    );
  }
}

// API keys never act as an administrator, whatever their owner is; row
// visibility checks keep using `isAdmin`.
export function isAdminActor(user: AuthUser): boolean {
  return user.apiKeyId === undefined && user.isAdmin === true;
}

/**
 * Whether the caller holds a permission, without throwing. Applies the same
 * rules as `requirePermission`: an API key holds it only if the scope was
 * granted to the key and its owner still holds it; a key never counts as an
 * administrator. Use it for presentation decisions inside a route that has
 * already passed its own guard.
 */
export async function hasEffectivePermission(
  user: AuthUser,
  permission: Permission,
): Promise<boolean> {
  if (!user.id) return false;
  if (user.apiKeyScopes !== undefined) {
    if (!user.apiKeyScopes.includes(permission)) return false;
    return (await getUserPermissions(user.id)).has(permission);
  }
  if (user.isAdmin) return true;
  return hasPermission(user.id, permission);
}

/**
 * Refuse unless the caller holds one of the permissions. For routes that already
 * passed requireApiAuth: unlike requirePermission it opens nothing to API keys.
 */
export async function requireEffectivePermission(
  user: AuthUser,
  ...permissions: Permission[]
): Promise<void> {
  for (const permission of permissions) {
    if (await hasEffectivePermission(user, permission)) return;
  }
  throw new ForbiddenError(
    "insufficient_permission",
    "Insufficient permissions",
  );
}

/** Block every access for a locked-out org (past grace, or deactivated). */
export function assertOrgNotLocked(user: AuthUser): void {
  if (user.orgStatus === "locked_out") {
    throw new ForbiddenError("org_locked", "Organization suspended");
  }
}

/**
 * Require authentication for API routes.
 * Also blocks fully locked-out organizations (past grace period).
 */
export async function requireApiAuth(): Promise<AuthUser> {
  const user = await getAuthUser();
  rejectApiKey(user);
  assertOrgNotLocked(user);
  return user;
}

/**
 * Block writes while the org is read-only (grace period) or locked out.
 * Call in every mutating handler, next to requireNotDemoMode().
 */
export async function requireWritableOrg(user: AuthUser): Promise<void> {
  assertOrgNotLocked(user);
  if (user.orgStatus === "read_only") {
    throw new ForbiddenError(
      "org_read_only",
      "Organization is in read-only mode",
    );
  }
}

/**
 * Require that the user's organization is entitled to a gated feature. Uses
 * the entitlements loaded with the user (no extra query) and falls back to a
 * lookup by organization id for a hand-built user. Outside cloud mode the
 * self-hosted policy decides. Throws EntitlementError (403,
 * feature_not_entitled). Call after requireApiAuth/requireApiAdmin/
 * requirePermission.
 */
export async function requireFeature(
  user: AuthUser,
  feature: GatedFeature,
): Promise<void> {
  const entitlements = isCloudMode()
    ? (user.entitlements ??
      (await getEffectiveEntitlements(user.organizationId ?? null)))
    : getSelfHostedPolicy().entitlements;
  if (!allowsFeature(entitlements, feature)) {
    throw new EntitlementError(feature);
  }
}

/**
 * Require admin role for API routes.
 * Also blocks fully locked-out organizations (past grace period) by delegating
 * the suspension check to requireApiAuth.
 */
export async function requireApiAdmin(): Promise<AuthUser> {
  const user = await requireApiAuth();

  if (!user.isAdmin) {
    throw new ForbiddenError("not_admin", "Admin access required");
  }

  return user;
}

/**
 * Require platform super-admin access for global settings.
 *
 * Gates platform-wide configuration (SSO, LDAP, Freshdesk, integrations,
 * organization management) that affects all tenants. Fails closed: see
 * isSuperAdmin for the exact rules.
 */
export async function requireSuperAdmin(): Promise<AuthUser> {
  const user = await requireApiAdmin();

  if (!(await isSuperAdmin(user))) {
    throw new ForbiddenError("not_super_admin", "Super-admin access required");
  }

  return user;
}

/**
 * Check if user has request permission
 */
export async function requireApiCanRequest(): Promise<AuthUser> {
  const user = await getAuthUser();
  rejectApiKey(user);
  assertOrgNotLocked(user);

  if (!user.canRequest && !user.isAdmin) {
    throw new ForbiddenError(
      "request_permission",
      "Request permission required",
    );
  }

  return user;
}

/**
 * Require specific permission(s) for API routes
 * Checks RBAC permissions via user roles. Admin users pass all checks.
 */
export async function requirePermission(
  ...permissions: Permission[]
): Promise<AuthUser> {
  const user = await getAuthUser();

  if (!user.id) {
    throw new UnauthorizedError();
  }

  assertOrgNotLocked(user);

  if (user.apiKeyScopes !== undefined) {
    // A key can never exceed its owner: the scope must be granted to the key
    // and still be held by the owner today.
    const scopes = user.apiKeyScopes;
    const scoped = permissions.filter((p) => scopes.includes(p));
    const ownerPermissions =
      scoped.length > 0 ? await getUserPermissions(user.id) : new Set();
    if (!scoped.some((p) => ownerPermissions.has(p))) {
      throw new ForbiddenError("api_key_scope", "API key lacks required scope");
    }
    return user;
  }

  // Admin users bypass RBAC permission checks (session auth only)
  if (user.isAdmin) {
    return user;
  }

  const hasAccess =
    permissions.length === 1
      ? await hasPermission(user.id, permissions[0])
      : await hasAnyPermission(user.id, permissions);

  if (!hasAccess) {
    throw new ForbiddenError(
      "insufficient_permission",
      "Insufficient permissions",
    );
  }

  return user;
}
