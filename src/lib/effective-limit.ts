import { isCloudMode } from "@/lib/deployment-mode";
import { getSelfHostedPolicy } from "@/lib/self-hosted-policy";

/**
 * The limit that applies: the stored column in cloud mode (-1 = unlimited), the
 * self-hosted policy otherwise. null means unlimited.
 */
export function effectiveLimit(
  resource: "assets" | "users",
  stored: number | null | undefined,
): number | null {
  if (!isCloudMode()) {
    const { maxAssets, maxUsers } = getSelfHostedPolicy().entitlements;
    return resource === "assets" ? maxAssets : maxUsers;
  }
  return stored == null || stored === -1 ? null : stored;
}
