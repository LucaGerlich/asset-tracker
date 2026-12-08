import { redirect } from "next/navigation";
import type { Permission } from "@/lib/rbac";
import { isBillingEnabled } from "@/lib/deployment-mode";
import { allowsFeature, type GatedFeature } from "@/lib/entitlements-shared";
import {
  getOrganizationContext,
  type OrganizationContext,
} from "@/lib/organization-context";

interface PageAccessOptions {
  /** Permission that grants access. */
  permission?: Permission;
  /** Id of the record being viewed; the owner may always access their own. */
  selfId?: string;
}

/**
 * Server-page guard. Call it before loading any data so that a visitor
 * without access gets the same redirect for existing and missing ids.
 * With no options the page is admin-only.
 */
export async function requirePageAccess(
  options: PageAccessOptions,
): Promise<OrganizationContext> {
  const ctx = await getOrganizationContext();

  if (!ctx) {
    redirect("/login");
  }

  const allowed =
    ctx.isAdmin ||
    (options.permission !== undefined &&
      ctx.permissions.has(options.permission)) ||
    (options.selfId !== undefined && options.selfId === ctx.userId);

  if (!allowed) {
    redirect("/dashboard");
  }

  return ctx;
}

/**
 * Whether a page's feature is available to the viewer's organization, and
 * whether the "not available" panel may link to billing (admins of a
 * deployment with billing). The page renders FeatureUnavailable itself: the
 * guard above stays a redirect-or-context function.
 */
export function pageFeatureState(
  ctx: Pick<OrganizationContext, "isAdmin" | "entitlements">,
  feature: GatedFeature,
): { available: boolean; billingEnabled: boolean } {
  return {
    available: allowsFeature(ctx.entitlements, feature),
    billingEnabled: ctx.isAdmin && isBillingEnabled(),
  };
}
