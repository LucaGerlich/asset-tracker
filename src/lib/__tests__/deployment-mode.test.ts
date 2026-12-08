import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { isBillingEnabled, isCloudMode } from "@/lib/deployment-mode";
import {
  TEST_CONTROL_PLANE_SECRET,
  stubCloudMode,
} from "../../../tests/setup/cloud-mode";

beforeEach(() => {
  // Hermetic: nothing from the developer's shell may leak into these cases.
  for (const name of [
    "CONTROL_PLANE_SECRET",
    "BILLING_URL",
    "STRIPE_SECRET_KEY",
    "SELF_HOSTED",
  ]) {
    vi.stubEnv(name, "");
  }
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("isCloudMode", () => {
  it("is false by default: a self-hoster sets nothing", () => {
    expect(isCloudMode()).toBe(false);
  });

  it("is true while CONTROL_PLANE_SECRET is set", () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", TEST_CONTROL_PLANE_SECRET);
    expect(isCloudMode()).toBe(true);
  });

  it("ignores the deprecated SELF_HOSTED variable in both directions", () => {
    vi.stubEnv("SELF_HOSTED", "true");
    expect(isCloudMode()).toBe(false);

    stubCloudMode();
    vi.stubEnv("SELF_HOSTED", "false");
    expect(isCloudMode()).toBe(true);
    vi.stubEnv("SELF_HOSTED", "true");
    expect(isCloudMode()).toBe(true);
  });
});

describe("stubCloudMode", () => {
  it("uses a secret that satisfies the 32 character minimum", () => {
    expect(TEST_CONTROL_PLANE_SECRET).toHaveLength(48);
  });

  it("switches cloud mode on and unstubAllEnvs switches it off again", () => {
    stubCloudMode();
    expect(isCloudMode()).toBe(true);
    expect(process.env.SUPER_ADMIN_EMAILS).toBe("operator@example.com");
    expect(JSON.parse(process.env.NEW_ORG_ENTITLEMENTS ?? "")).toEqual({
      features: [],
      maxAssets: 100,
      maxUsers: 3,
    });

    vi.unstubAllEnvs();
    expect(isCloudMode()).toBe(false);
  });
});

describe("isBillingEnabled", () => {
  it("is false outside cloud mode, even with billing configured", () => {
    vi.stubEnv("BILLING_URL", "https://billing.example.com");
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
    expect(isBillingEnabled()).toBe(false);
  });

  it("is false in cloud mode with no billing configured", () => {
    stubCloudMode();
    expect(isBillingEnabled()).toBe(false);
  });

  it("is true in cloud mode with the control plane's BILLING_URL", () => {
    stubCloudMode();
    vi.stubEnv("BILLING_URL", "https://billing.example.com");
    expect(isBillingEnabled()).toBe(true);
  });

  it("is true in cloud mode while legacy billing is active", () => {
    stubCloudMode();
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
    expect(isBillingEnabled()).toBe(true);
  });
});
