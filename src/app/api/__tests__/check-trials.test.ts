import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/cron-auth", () => ({ isValidCronAuth: vi.fn(() => true) }));

import { GET } from "@/app/api/cron/check-trials/route";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_x");
  mockPrisma.organization.findMany.mockResolvedValue([
    { id: "org-1", name: "Acme", trialEndsAt: new Date(0) },
  ] as never);
  mockPrisma.organization.updateMany.mockResolvedValue({ count: 1 } as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("GET /api/cron/check-trials", () => {
  it("records starter entitlements when legacy billing is active", async () => {
    await GET();

    expect(mockPrisma.organization.updateMany.mock.calls[0][0]?.data).toEqual({
      plan: "starter",
      trialEndsAt: null,
      maxAssets: 100,
      maxUsers: 3,
      entitlements: { features: [], maxAssets: 100, maxUsers: 3 },
    });
  });

  it("re-asserts the trial filter in the update so a concurrent checkout wins", async () => {
    await GET();

    expect(mockPrisma.organization.updateMany.mock.calls[0][0]?.where).toEqual({
      id: { in: ["org-1"] },
      plan: "professional",
      stripeSubscriptionId: null,
      trialEndsAt: { lt: expect.any(Date) },
    });
  });

  it("does nothing, and queries nothing, without legacy billing", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");

    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ downgraded: 0 });
    expect(mockPrisma.organization.findMany).not.toHaveBeenCalled();
    expect(mockPrisma.organization.updateMany).not.toHaveBeenCalled();
  });
});
