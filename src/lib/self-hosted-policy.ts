import type { OrgStatus } from "@/lib/org-suspension";
import { UNRESTRICTED, type Entitlements } from "@/lib/entitlements-shared";

/**
 * What a deployment without a control plane (no CONTROL_PLANE_SECRET) grants
 * every organization: always active, every feature, no limits. Stored status,
 * lock and entitlement values are ignored there.
 *
 * Every place that means "outside cloud mode" in the sense of status,
 * entitlements or limits reads this policy instead of branching on the mode, so
 * the rule can change in one place. Hosting decisions (internal API, billing
 * handoff, deployment marker, events to the control plane) use isCloudMode().
 */
export interface SelfHostedPolicy {
  status: OrgStatus;
  entitlements: Entitlements;
}

export function getSelfHostedPolicy(): SelfHostedPolicy {
  return {
    status: "active",
    entitlements: {
      features: [...UNRESTRICTED.features],
      maxAssets: UNRESTRICTED.maxAssets,
      maxUsers: UNRESTRICTED.maxUsers,
    },
  };
}
