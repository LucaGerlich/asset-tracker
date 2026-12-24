import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import { cache } from "react";
import { apiKeyFromHeaders } from "./api-key-header";
import prisma from "./prisma";
import { resolveOrgAccess } from "./org-access";
import type { OrgStatus } from "./org-suspension";
import type { Entitlements } from "./entitlements-shared";

/** Typed interface for dynamic Prisma model access */
interface PrismaDelegate {
  findFirst: (args: Record<string, unknown>) => Promise<unknown>;
}

/** Safely access a Prisma delegate by name for dynamic model queries. */
function getPrismaDelegate(name: string): PrismaDelegate | undefined {
  const delegate: unknown =
    name in prisma ? prisma[name as keyof typeof prisma] : undefined;
  if (delegate && typeof delegate === "object" && "findFirst" in delegate) {
    return delegate as PrismaDelegate;
  }
  return undefined;
}

export interface OrganizationContext {
  organization: {
    id: string;
    name: string;
    slug: string;
    settings: Record<string, unknown> | null;
    /** Idle logout in minutes; 0 means off. */
    autoLogoutMinutes: number;
  } | null;
  /** Status of the organization, resolved from the row loaded with the user. */
  orgStatus: OrgStatus;
  /** Entitlements of the organization, resolved from the same row. */
  entitlements: Entitlements;
  userId: string;
  departmentId: string | null;
  isAdmin: boolean;
  permissions: Set<string>;
  /** Start of the current browser session in ms; null for an API-key caller. */
  sessionStartedAt: number | null;
}

type ContextUser = NonNullable<Awaited<ReturnType<typeof loadUser>>>;

function loadUser(userId: string) {
  return prisma.user.findUnique({
    where: { userid: userId },
    include: { organization: true, roles: { include: { role: true } } },
  });
}

function toContext(
  user: ContextUser,
  permissions: Set<string>,
  isAdmin: boolean,
  sessionStartedAt: number | null = null,
): OrganizationContext {
  const access = resolveOrgAccess(
    user.organization ?? null,
    user.organizationId ?? null,
  );
  return {
    organization: user.organization
      ? {
          id: user.organization.id,
          name: user.organization.name,
          slug: user.organization.slug,
          settings: user.organization.settings as Record<
            string,
            unknown
          > | null,
          autoLogoutMinutes: user.organization.autoLogoutMinutes ?? 0,
        }
      : null,
    orgStatus: access.status,
    entitlements: access.entitlements,
    userId: user.userid,
    departmentId: user.departmentId,
    isAdmin,
    permissions,
    sessionStartedAt,
  };
}

/**
 * Get the organization context for the current user.
 * Works with both session (cookie) and API key authentication.
 *
 * Cached per server request (React `cache`): the root layout and every guarded
 * page ask for it and the lookups are identical within one request. Outside a
 * server render `cache` does not memoise.
 */
export const getOrganizationContext = cache(
  async function getOrganizationContext(): Promise<OrganizationContext | null> {
    let userId: string | undefined;
    let apiKeyScopes: string[] | undefined;
    let sessionStartedAt: number | null = null;

    // Same order as getAuthUser: an API key wins over a session cookie, so the
    // organization always belongs to the user whose permissions were checked.
    const requestHeaders = await headers();
    const session = apiKeyFromHeaders(requestHeaders)
      ? null
      : await auth.api.getSession({ headers: requestHeaders });
    if (session?.user?.id) {
      userId = session.user.id;
      const createdAt = session.session?.createdAt;
      const startedAt = createdAt ? new Date(createdAt).getTime() : NaN;
      sessionStartedAt = Number.isFinite(startedAt) ? startedAt : null;
    }

    // No session was used: the caller is an API key or not signed in
    if (!userId) {
      try {
        const { getAuthUser } = await import("./api-auth");
        const authUser = await getAuthUser();
        userId = authUser.id;
        apiKeyScopes = authUser.apiKeyScopes;
      } catch {
        return null;
      }
    }

    if (!userId) {
      return null;
    }

    const user = await loadUser(userId);

    // A deactivated account has no context, even with a still-valid cookie.
    if (!user || !user.isActive) {
      return null;
    }

    // An API key never acts as an admin and never exceeds its scopes: it holds
    // the scopes its owner still has (same rule as requirePermission).
    if (apiKeyScopes !== undefined) {
      const { getUserPermissions } = await import("./rbac");
      const ownerPermissions = await getUserPermissions(user.userid);
      return toContext(
        user,
        new Set(
          apiKeyScopes.filter((scope) => ownerPermissions.has(scope as never)),
        ),
        false,
      );
    }

    // Collect permissions from roles
    const permissions = new Set<string>();
    user.roles.forEach((userRole) => {
      userRole.role.permissions.forEach((perm) => {
        permissions.add(perm);
      });
    });

    // Admins have all permissions
    if (user.isadmin) {
      const { PERMISSIONS } = await import("./rbac");
      Object.keys(PERMISSIONS).forEach((perm) => permissions.add(perm));
    }

    return toContext(user, permissions, user.isadmin, sessionStartedAt);
  },
);

/**
 * Scope a Prisma where clause to the user's organization
 * Returns the original where if user has no organization (for backward compatibility)
 */
/**
 * Scope a Prisma where clause to the user's organization.
 * Strict scoping — only returns records matching the user's org.
 */
export function scopeToOrganization<T extends Record<string, unknown>>(
  baseWhere: T,
  organizationId?: string | null,
): T {
  if (!organizationId) {
    return {
      ...baseWhere,
      organizationId: null,
    };
  }

  return {
    ...baseWhere,
    organizationId,
  };
}

/**
 * Check if the current user can access a resource based on organization
 */
export async function canAccessResource(
  resourceOrganizationId: string | null | undefined,
  userOrganizationId: string | null | undefined,
  isAdmin: boolean,
): Promise<boolean> {
  // Admins can access resources within their own organization or unscoped resources
  if (isAdmin) {
    if (!resourceOrganizationId) return true;
    if (!userOrganizationId) return true;
    return resourceOrganizationId === userOrganizationId;
  }

  // If resource has no organization, it's accessible by all
  if (!resourceOrganizationId) {
    return true;
  }

  // If user has no organization but resource does, deny access
  if (!userOrganizationId) {
    return false;
  }

  return resourceOrganizationId === userOrganizationId;
}

/**
 * Verify that an entity (asset, accessory, consumable, licence) belongs to
 * the given organization. Used to prevent cross-tenant data access.
 */
export async function verifyEntityOrgOwnership(
  entityType: string,
  entityId: string,
  organizationId: string | null | undefined,
): Promise<boolean> {
  // Maps request entity types to Prisma model delegates and their PK field.
  // Model names must match the Prisma schema exactly.
  const modelMap: Record<string, { delegate: string; idField: string }> = {
    asset: { delegate: "asset", idField: "assetid" },
    accessory: { delegate: "accessories", idField: "accessorieid" },
    consumable: { delegate: "consumable", idField: "consumableid" },
    licence: { delegate: "licence", idField: "licenceid" },
    component: { delegate: "component", idField: "id" },
  };

  const config = modelMap[entityType];
  if (!config) return false;

  // Dynamic Prisma model access — delegate names are validated by the map above
  const model = getPrismaDelegate(config.delegate);
  if (!model?.findFirst) return false;

  const entity = await model.findFirst({
    where: {
      [config.idField]: entityId,
      organizationId: organizationId ?? null,
    },
    select: { [config.idField]: true },
  });

  return !!entity;
}

/**
 * Get organization by slug
 */
export async function getOrganizationBySlug(slug: string) {
  return prisma.organization.findUnique({
    where: { slug },
    include: {
      departments: {
        where: { parentId: null }, // Top-level departments only
        include: {
          children: true,
        },
      },
      _count: {
        select: {
          users: true,
          assets: true,
          accessories: true,
          licences: true,
          consumables: true,
        },
      },
    },
  });
}
