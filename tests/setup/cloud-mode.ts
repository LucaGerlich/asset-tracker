import { vi } from "vitest";
import type { Entitlements } from "@/lib/entitlements-shared";

/**
 * Test helpers for cloud mode.
 *
 * Without CONTROL_PLANE_SECRET the code under test follows the self-hosted
 * policy (src/lib/self-hosted-policy.ts). A test that needs the hosted
 * behaviour calls stubCloudMode() and restores the environment with
 * vi.unstubAllEnvs() in afterEach. There is no global default, so a test reads
 * as what it exercises.
 */

/** A fixed 48-character secret; never a real credential. */
export const TEST_CONTROL_PLANE_SECRET =
  "test-control-plane-secret-0123456789-abcdefghijk";

/** What a new organization gets in cloud-mode tests. */
export const TEST_NEW_ORG_ENTITLEMENTS: Entitlements = {
  features: [],
  maxAssets: 100,
  maxUsers: 3,
};

export const TEST_SUPER_ADMIN_EMAIL = "operator@example.com";

/** Puts the process into cloud mode with a valid control-plane configuration. */
export function stubCloudMode(): void {
  vi.stubEnv("CONTROL_PLANE_SECRET", TEST_CONTROL_PLANE_SECRET);
  vi.stubEnv("NEW_ORG_ENTITLEMENTS", JSON.stringify(TEST_NEW_ORG_ENTITLEMENTS));
  vi.stubEnv("SUPER_ADMIN_EMAILS", TEST_SUPER_ADMIN_EMAIL);
}
