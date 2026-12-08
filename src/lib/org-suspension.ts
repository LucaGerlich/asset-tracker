import prisma from "@/lib/prisma";
import { isCloudMode } from "@/lib/deployment-mode";
import { getSelfHostedPolicy } from "@/lib/self-hosted-policy";

export type OrgStatus = "active" | "read_only" | "locked_out";

const GRACE_PERIOD_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface OrgSuspensionFields {
  isActive: boolean;
  suspendedAt: Date | null;
  /** Control-plane lock, written only by the internal API. Optional so older row shapes still type-check. */
  lockedAt?: Date | null;
}

/**
 * Precedence: a control-plane lock and an inactive org are locked out first; a
 * suspension is read-only for 14 days and locked out afterwards.
 */
export function getOrgStatus(org: OrgSuspensionFields): OrgStatus {
  if (org.lockedAt) return "locked_out";
  if (!org.isActive) return "locked_out";
  if (!org.suspendedAt) return "active";
  const days = (Date.now() - org.suspendedAt.getTime()) / DAY_MS;
  return days <= GRACE_PERIOD_DAYS ? "read_only" : "locked_out";
}

/** Status for an org row that may be missing; outside cloud mode the self-hosted policy decides. */
export function resolveOrgStatus(org: OrgSuspensionFields | null): OrgStatus {
  if (!isCloudMode()) return getSelfHostedPolicy().status;
  if (!org) return "active";
  return getOrgStatus(org);
}

/** One-query lookup for callers without a loaded user (proxy, SCIM). */
export async function getOrgSuspensionStatus(
  organizationId: string | null | undefined,
): Promise<OrgStatus> {
  if (!isCloudMode()) return getSelfHostedPolicy().status;
  if (!organizationId) return "active";
  const org = await prisma.organization.findUnique({
    where: { id: organizationId },
    select: { isActive: true, suspendedAt: true, lockedAt: true },
  });
  return resolveOrgStatus(org);
}
