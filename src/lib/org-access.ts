import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { isCloudMode } from "@/lib/deployment-mode";
import { resolveEntitlements } from "@/lib/entitlements";
import type { Entitlements } from "@/lib/entitlements-shared";
import {
  resolveOrgStatus,
  type OrgStatus,
  type OrgSuspensionFields,
} from "@/lib/org-suspension";

/**
 * Organization status and entitlements from one row. Loaded with the user in
 * the existing organization select (no second query) and by organization id
 * for callers without a user (SCIM, crons, syncs, server pages).
 */

/** The organization columns that decide access. Every select that feeds a status uses this. */
export const orgAccessSelect = {
  isActive: true,
  suspendedAt: true,
  lockedAt: true,
  entitlements: true,
} satisfies Prisma.OrganizationSelect;

export interface OrgAccess {
  status: OrgStatus;
  entitlements: Entitlements;
}

/**
 * Pure: derive access from an organization row loaded with orgAccessSelect.
 * A missing row (or a caller without an organization) is active with the
 * new-organization entitlements; outside cloud mode everything is unrestricted.
 */
export function resolveOrgAccess(
  org: (OrgSuspensionFields & { entitlements?: unknown }) | null,
  orgId: string | null,
): OrgAccess {
  return {
    status: resolveOrgStatus(org),
    entitlements: resolveEntitlements(org?.entitlements, { orgId }),
  };
}

/** One primary-key read in cloud mode, none otherwise. */
export async function getOrgAccess(orgId: string | null): Promise<OrgAccess> {
  if (!isCloudMode() || !orgId) return resolveOrgAccess(null, orgId || null);

  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: orgAccessSelect,
  });
  return resolveOrgAccess(org, orgId);
}

/** Per-run memo of access reads, keyed by organization id. */
export type OrgAccessCache = Map<string, Promise<OrgAccess>>;

/**
 * getOrgAccess memoised for the duration of one run (cron, sync, workflow
 * pass). Concurrent callers share one read; a failed read is not kept.
 */
export function getCachedOrgAccess(
  orgId: string,
  cache: OrgAccessCache,
): Promise<OrgAccess> {
  const cached = cache.get(orgId);
  if (cached) return cached;

  const pending = getOrgAccess(orgId).catch((error: unknown) => {
    cache.delete(orgId);
    throw error;
  });
  cache.set(orgId, pending);
  return pending;
}
