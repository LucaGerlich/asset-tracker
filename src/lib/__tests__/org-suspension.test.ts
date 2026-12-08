import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/prisma");

vi.mock("@/lib/deployment-mode", () => ({
  isCloudMode: vi.fn().mockReturnValue(true),
}));

import prisma from "@/lib/prisma";
import { isCloudMode } from "@/lib/deployment-mode";
import { getSelfHostedPolicy } from "@/lib/self-hosted-policy";
import {
  getOrgStatus,
  getOrgSuspensionStatus,
  resolveOrgStatus,
} from "@/lib/org-suspension";

const mockPrisma = vi.mocked(prisma, true);
const mockIsCloudMode = vi.mocked(isCloudMode);

const NOW = new Date("2026-09-02T00:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;

beforeEach(() => {
  vi.clearAllMocks();
  mockIsCloudMode.mockReturnValue(true);
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("getOrgStatus", () => {
  it("is active for a non-suspended org", () => {
    const status = getOrgStatus({ isActive: true, suspendedAt: null });
    expect(status).toBe("active");
  });

  it("is locked_out when isActive is false with no suspendedAt (admin-triggered)", () => {
    const status = getOrgStatus({ isActive: false, suspendedAt: null });
    expect(status).toBe("locked_out");
  });

  it("is locked_out when isActive is false, even inside the grace period", () => {
    const status = getOrgStatus({
      isActive: false,
      suspendedAt: new Date(NOW.getTime() - 2 * DAY_MS),
    });
    expect(status).toBe("locked_out");
  });

  it("is read_only when suspended within 14 days and still active", () => {
    const status = getOrgStatus({
      isActive: true,
      suspendedAt: new Date(NOW.getTime() - 2 * DAY_MS),
    });
    expect(status).toBe("read_only");
  });

  it("is read_only when suspended 13 days ago (within the grace period)", () => {
    const status = getOrgStatus({
      isActive: true,
      suspendedAt: new Date(NOW.getTime() - 13 * DAY_MS),
    });
    expect(status).toBe("read_only");
  });

  it("is read_only at exactly the 14-day grace period boundary", () => {
    const status = getOrgStatus({
      isActive: true,
      suspendedAt: new Date(NOW.getTime() - 14 * DAY_MS),
    });
    expect(status).toBe("read_only");
  });

  it("is locked_out once 15 days have passed (past the grace period)", () => {
    const status = getOrgStatus({
      isActive: true,
      suspendedAt: new Date(NOW.getTime() - 15 * DAY_MS),
    });
    expect(status).toBe("locked_out");
  });
});

describe("resolveOrgStatus", () => {
  it("is active for a missing org", () => {
    expect(resolveOrgStatus(null)).toBe("active");
  });

  it("is active outside cloud mode regardless of the row", () => {
    mockIsCloudMode.mockReturnValue(false);
    expect(resolveOrgStatus({ isActive: false, suspendedAt: null })).toBe(
      "active",
    );
  });

  it("stays active outside cloud mode for a long-suspended organization", () => {
    // A database restored from the hosted service must never lock a self-hoster out.
    mockIsCloudMode.mockReturnValue(false);
    expect(
      resolveOrgStatus({
        isActive: false,
        suspendedAt: new Date(NOW.getTime() - 400 * DAY_MS),
      }),
    ).toBe(getSelfHostedPolicy().status);
  });

  it("derives the status otherwise", () => {
    expect(resolveOrgStatus({ isActive: false, suspendedAt: null })).toBe(
      "locked_out",
    );
  });
});

describe("getOrgSuspensionStatus", () => {
  it("returns active outside cloud mode regardless of org state", async () => {
    mockIsCloudMode.mockReturnValue(false);
    mockPrisma.organization.findUnique.mockResolvedValue({
      isActive: false,
      suspendedAt: new Date(NOW.getTime() - 30 * DAY_MS),
    } as any);

    const status = await getOrgSuspensionStatus("org-1");
    expect(status).toBe("active");
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it("returns active when the organization is not found", async () => {
    mockPrisma.organization.findUnique.mockResolvedValue(null);

    const status = await getOrgSuspensionStatus("org-missing");
    expect(status).toBe("active");
  });

  it("returns the derived status for a suspended org past the grace period", async () => {
    mockPrisma.organization.findUnique.mockResolvedValue({
      isActive: false,
      suspendedAt: new Date(NOW.getTime() - 15 * DAY_MS),
    } as any);

    const status = await getOrgSuspensionStatus("org-1");
    expect(status).toBe("locked_out");
  });
});

describe("lockedAt (control-plane lock)", () => {
  async function setCloudMode(enabled: boolean): Promise<void> {
    mockIsCloudMode.mockReturnValue(enabled);
  }

  beforeEach(async () => {
    await setCloudMode(true);
  });

  it("locks out an otherwise active org", () => {
    expect(
      getOrgStatus({ isActive: true, suspendedAt: null, lockedAt: NOW }),
    ).toBe("locked_out");
  });

  it("beats a fresh suspension that would only be read-only", () => {
    expect(
      getOrgStatus({
        isActive: true,
        suspendedAt: new Date(NOW.getTime() - 2 * DAY_MS),
        lockedAt: NOW,
      }),
    ).toBe("locked_out");
  });

  it("falls through to the existing rules when lockedAt is null or missing", () => {
    expect(
      getOrgStatus({ isActive: true, suspendedAt: null, lockedAt: null }),
    ).toBe("active");
    expect(getOrgStatus({ isActive: true, suspendedAt: null })).toBe("active");
    expect(
      getOrgStatus({
        isActive: true,
        suspendedAt: new Date(NOW.getTime() - 2 * DAY_MS),
        lockedAt: null,
      }),
    ).toBe("read_only");
  });

  it("applies through resolveOrgStatus in cloud mode", () => {
    expect(
      resolveOrgStatus({ isActive: true, suspendedAt: null, lockedAt: NOW }),
    ).toBe("locked_out");
  });

  it("is ignored by resolveOrgStatus outside cloud mode", async () => {
    await setCloudMode(false);

    expect(
      resolveOrgStatus({ isActive: true, suspendedAt: null, lockedAt: NOW }),
    ).toBe("active");
  });

  it("is selected and applied by getOrgSuspensionStatus", async () => {
    mockPrisma.organization.findUnique.mockResolvedValue({
      isActive: true,
      suspendedAt: null,
      lockedAt: NOW,
    } as never);

    expect(await getOrgSuspensionStatus("org-1")).toBe("locked_out");
    expect(mockPrisma.organization.findUnique).toHaveBeenCalledWith({
      where: { id: "org-1" },
      select: { isActive: true, suspendedAt: true, lockedAt: true },
    });
  });

  it("is ignored by getOrgSuspensionStatus outside cloud mode, without a query", async () => {
    await setCloudMode(false);
    mockPrisma.organization.findUnique.mockResolvedValue({
      isActive: true,
      suspendedAt: null,
      lockedAt: NOW,
    } as never);

    expect(await getOrgSuspensionStatus("org-1")).toBe("active");
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });
});
