import type { AuthUser } from "@/lib/api-auth";
import { hasPermission } from "@/lib/rbac";

const SEES_EVERY_REQUEST = [
  "procurement:approve",
  "procurement:manage_orders",
  "procurement:receive",
] as const;

/**
 * Restricts purchase requests to the viewer's own, unless they decide on, order
 * or receive them. Shared by the list and the single request.
 */
export async function visibleRequestsWhere(
  user: AuthUser,
): Promise<{ requesterId?: string }> {
  if (user.isAdmin) return {};
  const userId = user.id ?? "";
  for (const permission of SEES_EVERY_REQUEST) {
    if (await hasPermission(userId, permission)) return {};
  }
  return { requesterId: userId };
}
