import { describe, it, expect, vi, afterEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");

import { GET } from "@/app/api/billing/usage/route";
import { requireApiAdmin } from "@/lib/api-auth";
import { stubCloudMode } from "../../../../tests/setup/cloud-mode";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/billing/usage", () => {
  it("answers 404 outside cloud mode without checking the caller", async () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", "");

    const response = await GET();

    expect(response.status).toBe(404);
    expect(vi.mocked(requireApiAdmin)).not.toHaveBeenCalled();
  });

  it("answers 404 in cloud mode when no billing is configured", async () => {
    stubCloudMode();
    vi.stubEnv("BILLING_URL", "");
    vi.stubEnv("STRIPE_SECRET_KEY", "");

    const response = await GET();

    expect(response.status).toBe(404);
  });
});
