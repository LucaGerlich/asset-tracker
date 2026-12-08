import { describe, it, expect } from "vitest";
import { getSelfHostedPolicy } from "@/lib/self-hosted-policy";
import { GATED_FEATURES } from "@/lib/entitlements-shared";

describe("getSelfHostedPolicy", () => {
  it("is always active with every feature and no limits", () => {
    expect(getSelfHostedPolicy()).toEqual({
      status: "active",
      entitlements: {
        features: [...GATED_FEATURES],
        maxAssets: null,
        maxUsers: null,
      },
    });
  });

  it("returns a fresh object so callers cannot change the policy", () => {
    const first = getSelfHostedPolicy();
    first.entitlements.features.pop();
    expect(getSelfHostedPolicy().entitlements.features).toHaveLength(
      GATED_FEATURES.length,
    );
  });
});
