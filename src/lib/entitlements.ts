import { z } from "zod";
import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { isCloudMode } from "@/lib/deployment-mode";
import { parseNewOrgEntitlements } from "@/lib/control-plane/config";
import { EntitlementError } from "@/lib/errors";
import { getSelfHostedPolicy } from "@/lib/self-hosted-policy";
import {
  GATED_FEATURES,
  allowsFeature,
  entitlementsSchema,
  featuresInOrder,
  type Entitlements,
  type GatedFeature,
} from "@/lib/entitlements-shared";

/**
 * Server-side entitlement resolution. Imports the database client, so client
 * code uses entitlements-shared.ts instead (the repo's `*-shared.ts` plus
 * server module convention; the `server-only` package is not installed).
 *
 * Outside cloud mode every function answers with the self-hosted policy and
 * never reads the stored value, so SaaS data restored into a self-hosted
 * database cannot restrict it. In cloud mode the stored value wins; NULL, an invalid value and
 * a caller without an organization all get NEW_ORG_ENTITLEMENTS.
 */

const KNOWN_FEATURES: ReadonlySet<string> = new Set(GATED_FEATURES);

/**
 * The lenient read shape: feature names may be unknown (dropped below) and
 * unknown keys are ignored. The limits reuse the strict write schema.
 */
const storedEntitlementsSchema = z.object({
  features: z.array(z.string()),
  maxAssets: entitlementsSchema.shape.maxAssets,
  maxUsers: entitlementsSchema.shape.maxUsers,
});

export interface ParsedStoredEntitlements {
  entitlements: Entitlements;
  droppedFeatures: string[];
}

function isGatedFeature(value: string): value is GatedFeature {
  return KNOWN_FEATURES.has(value);
}

/**
 * Read a stored value leniently: unknown features are dropped and reported,
 * everything else must match the strict shape. Returns null for SQL NULL, JSON
 * null, undefined or an invalid shape.
 */
export function parseStoredEntitlements(
  value: unknown,
): ParsedStoredEntitlements | null {
  const parsed = storedEntitlementsSchema.safeParse(value);
  if (!parsed.success) return null;

  const { features, maxAssets, maxUsers } = parsed.data;
  return {
    entitlements: {
      features: featuresInOrder(features.filter(isGatedFeature)),
      maxAssets,
      maxUsers,
    },
    droppedFeatures: [...new Set(features.filter((f) => !isGatedFeature(f)))],
  };
}

/**
 * Resolve the effective entitlements from a stored value (spec section 2).
 * Throws in cloud mode when the new-organization value is needed but
 * NEW_ORG_ENTITLEMENTS is missing or invalid; startup validation rejects such
 * an environment first.
 */
export function resolveEntitlements(
  stored: unknown,
  context: { orgId: string | null },
): Entitlements {
  if (!isCloudMode()) return getSelfHostedPolicy().entitlements;

  if (context.orgId === null || stored === null || stored === undefined) {
    return parseNewOrgEntitlements();
  }

  const parsed = parseStoredEntitlements(stored);
  if (!parsed) {
    logger.error(
      "Stored entitlements are invalid; using the new-organization entitlements",
      { organizationId: context.orgId },
    );
    return parseNewOrgEntitlements();
  }

  if (parsed.droppedFeatures.length > 0) {
    logger.warn("Stored entitlements name unknown features; ignoring them", {
      organizationId: context.orgId,
      features: parsed.droppedFeatures,
    });
  }
  return parsed.entitlements;
}

/**
 * Entitlements by organization id, for callers without a loaded user (SCIM,
 * crons, syncs, server pages). One primary-key read in cloud mode, none
 * otherwise. Routes that hold an AuthUser use user.entitlements instead.
 */
export async function getEffectiveEntitlements(
  orgId: string | null,
): Promise<Entitlements> {
  if (!isCloudMode() || !orgId) {
    return resolveEntitlements(undefined, { orgId: orgId || null });
  }

  const org = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { entitlements: true },
  });
  return resolveEntitlements(org?.entitlements, { orgId });
}

export async function hasFeature(
  orgId: string | null,
  feature: GatedFeature,
): Promise<boolean> {
  return allowsFeature(await getEffectiveEntitlements(orgId), feature);
}

/** Throws EntitlementError (403, feature_not_entitled) when the feature is missing. */
export async function requireEntitlement(
  orgId: string | null,
  feature: GatedFeature,
): Promise<void> {
  if (!(await hasFeature(orgId, feature))) {
    throw new EntitlementError(feature);
  }
}
