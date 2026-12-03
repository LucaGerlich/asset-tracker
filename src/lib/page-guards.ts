import { redirect } from "next/navigation";
import type { Permission } from "@/lib/rbac";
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
