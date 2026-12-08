import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/deployment-mode", () => ({ isSelfHosted: () => false }));

import { LimitError } from "@/lib/errors";
import { assertSeatForReactivation, checkUserLimit } from "@/lib/tenant-limits";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.organization.findUnique.mockResolvedValue({
    maxUsers: 3,
  } as never);
});

describe("checkUserLimit", () => {
  it("counts only active users, so deactivated users do not use a seat", async () => {
    mockPrisma.user.count.mockResolvedValue(2);

    const result = await checkUserLimit("org-1");

    expect(mockPrisma.user.count).toHaveBeenCalledWith({
      where: { organizationId: "org-1", isActive: true },
    });
    expect(result).toEqual({ allowed: true, current: 2, max: 3 });
  });

  it("refuses at the limit", async () => {
    mockPrisma.user.count.mockResolvedValue(3);

    expect((await checkUserLimit("org-1")).allowed).toBe(false);
  });
});

describe("assertSeatForReactivation", () => {
  it("throws a LimitError for users at the limit", async () => {
    mockPrisma.user.count.mockResolvedValue(3);

    const error = await assertSeatForReactivation(
      mockPrisma as never,
      "org-1",
      "user-1",
    ).catch((e: unknown) => e);

    expect(error).toBeInstanceOf(LimitError);
    expect(error).toMatchObject({ resource: "users", max: 3 });
  });

  it("passes below the limit", async () => {
    mockPrisma.user.count.mockResolvedValue(2);

    await expect(
      assertSeatForReactivation(mockPrisma as never, "org-1", "user-1"),
    ).resolves.toBeUndefined();
  });
});
