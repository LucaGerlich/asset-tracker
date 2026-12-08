// src/lib/control-plane/internal-org.ts
import type { Prisma } from "@prisma/client";
import prisma from "@/lib/prisma";
import { getOrgStatus, type OrgStatus } from "@/lib/org-suspension";
import {
  parseStoredEntitlements,
  resolveEntitlements,
} from "@/lib/entitlements";
import {
  isOverLimit,
  type Entitlements,
  type OrgUsage,
} from "@/lib/entitlements-shared";
import {
  getBillingContacts,
  type BillingContact,
} from "@/lib/control-plane/billing-contact";

/** The organization columns the internal API reads (billing ones included). */
export const internalOrgSelect = {
  id: true,
  name: true,
  slug: true,
  createdAt: true,
  isActive: true,
  suspendedAt: true,
  lockedAt: true,
  entitlements: true,
  plan: true,
  stripeCustomerId: true,
  stripeSubscriptionId: true,
  trialEndsAt: true,
} satisfies Prisma.OrganizationSelect;

export type InternalOrgRow = Prisma.OrganizationGetPayload<{
  select: typeof internalOrgSelect;
}>;

export interface InternalOrgLegacy {
  plan: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  trialEndsAt: string | null;
}

/** The wire shape of an organization (spec section 4.2). */
export interface InternalOrg {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
  status: OrgStatus;
  isActive: boolean;
  suspendedAt: string | null;
  lockedAt: string | null;
  /** The stored value, or null when unset or invalid. Not the effective one. */
  entitlements: Entitlements | null;
  usage: OrgUsage;
  /** Measured against the effective entitlements; strictly above a limit. */
  overLimit: boolean;
  billingContact: BillingContact | null;
  /** Until phase 3a removes the legacy billing columns. */
  legacy?: InternalOrgLegacy;
}

export interface StatusSnapshot {
  status: OrgStatus;
  suspendedAt: string | null;
  lockedAt: string | null;
}

/** Status plus the two timestamps; also the before/after of status audits. */
export function statusSnapshot(
  row: Pick<InternalOrgRow, "isActive" | "suspendedAt" | "lockedAt">,
): StatusSnapshot {
  return {
    status: getOrgStatus(row),
    suspendedAt: row.suspendedAt?.toISOString() ?? null,
    lockedAt: row.lockedAt?.toISOString() ?? null,
  };
}

interface OrgCountRow {
  organizationId: string | null;
  _count: { _all: number };
}

function countsByOrg(rows: readonly OrgCountRow[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const row of rows) {
    if (row.organizationId) counts.set(row.organizationId, row._count._all);
  }
  return counts;
}

function buildInternalOrg(
  row: InternalOrgRow,
  usage: OrgUsage,
  billingContact: BillingContact | null,
): InternalOrg {
  const effective = resolveEntitlements(row.entitlements, { orgId: row.id });

  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    createdAt: row.createdAt.toISOString(),
    ...statusSnapshot(row),
    isActive: row.isActive,
    entitlements:
      parseStoredEntitlements(row.entitlements)?.entitlements ?? null,
    usage,
    overLimit: isOverLimit(effective, usage),
    billingContact,
    legacy: {
      plan: row.plan,
      stripeCustomerId: row.stripeCustomerId,
      stripeSubscriptionId: row.stripeSubscriptionId,
      trialEndsAt: row.trialEndsAt?.toISOString() ?? null,
    },
  };
}

/**
 * Maps organization rows to the wire shape with a fixed number of queries, so
 * a page of 100 organizations costs the same as one: two groupBy usage
 * counts (all assets, active users) and one billing contact lookup.
 * Never add a per-organization query here.
 */
export async function toInternalOrgs(
  rows: readonly InternalOrgRow[],
): Promise<InternalOrg[]> {
  if (rows.length === 0) return [];

  const ids = rows.map((row) => row.id);
  const [assetRows, userRows, contacts] = await Promise.all([
    prisma.asset.groupBy({
      by: ["organizationId"],
      where: { organizationId: { in: ids } },
      _count: { _all: true },
    }),
    prisma.user.groupBy({
      by: ["organizationId"],
      where: { organizationId: { in: ids }, isActive: true },
      _count: { _all: true },
    }),
    getBillingContacts(ids),
  ]);
  const assets = countsByOrg(assetRows);
  const users = countsByOrg(userRows);

  return rows.map((row) =>
    buildInternalOrg(
      row,
      { assets: assets.get(row.id) ?? 0, users: users.get(row.id) ?? 0 },
      contacts.get(row.id) ?? null,
    ),
  );
}
