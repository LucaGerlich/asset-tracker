import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-events", () => ({ auditSettingsChange: vi.fn() }));

import { GET, PUT } from "@/app/api/admin/settings/auto-logout/route";
import prisma from "@/lib/prisma";
import {
  requireApiAdmin,
  requireNotDemoMode,
  requireWritableOrg,
} from "@/lib/api-auth";
import { auditSettingsChange } from "@/lib/audit-events";
import { ForbiddenError } from "@/lib/errors";

const mockPrisma = vi.mocked(prisma, true);

const ORG = "11111111-1111-4111-8111-111111111111";
const admin = {
  id: "admin-1",
  isAdmin: true,
  organizationId: ORG,
  orgStatus: "active" as const,
};

const put = (body: unknown) =>
  PUT(
    createMockRequest("/api/admin/settings/auto-logout", {
      method: "PUT",
      body: body as Record<string, unknown>,
    }),
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireNotDemoMode).mockReturnValue(null as never);
  vi.mocked(requireApiAdmin).mockResolvedValue(admin as never);
  vi.mocked(requireWritableOrg).mockResolvedValue(undefined);
  mockPrisma.organization.update.mockResolvedValue({
    autoLogoutMinutes: 15,
  } as never);
  mockPrisma.organization.findUnique.mockResolvedValue({
    autoLogoutMinutes: 15,
  } as never);
});

describe("PUT /api/admin/settings/auto-logout", () => {
  it.each([
    ["negative", -1],
    ["above the maximum", 1441],
    ["not an integer", 12.5],
    ["a string", "30"],
    ["missing", undefined],
  ])("rejects a value that is %s with 400", async (_name, value) => {
    const res = await put({ autoLogoutMinutes: value });

    expect(res.status).toBe(400);
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
    expect(auditSettingsChange).not.toHaveBeenCalled();
  });

  it.each([0, 1, 1440])("accepts %s", async (minutes) => {
    const res = await put({ autoLogoutMinutes: minutes });

    expect(res.status).toBe(200);
  });

  it("writes the value to the caller's own organization only", async () => {
    const res = await put({ autoLogoutMinutes: 15, organizationId: "other" });

    expect(res.status).toBe(200);
    expect(mockPrisma.organization.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: ORG },
        data: expect.objectContaining({ autoLogoutMinutes: 15 }),
      }),
    );
    expect(await res.json()).toEqual({ autoLogoutMinutes: 15 });
  });

  it("stores 0 as off (null)", async () => {
    await put({ autoLogoutMinutes: 0 });

    expect(mockPrisma.organization.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ autoLogoutMinutes: null }),
      }),
    );
  });

  it("writes an audit entry with the section and key name only", async () => {
    await put({ autoLogoutMinutes: 15 });

    expect(auditSettingsChange).toHaveBeenCalledWith("admin-1", "auto_logout", [
      "autoLogoutMinutes",
    ]);
  });

  it("answers 403 for a caller who is not an admin", async () => {
    vi.mocked(requireApiAdmin).mockRejectedValue(
      new ForbiddenError("not_admin", "Admin access required"),
    );

    const res = await put({ autoLogoutMinutes: 15 });

    expect(res.status).toBe(403);
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
  });

  it("answers 403 for a read-only organization", async () => {
    vi.mocked(requireWritableOrg).mockRejectedValue(
      new ForbiddenError("org_read_only", "Organization is in read-only mode"),
    );

    const res = await put({ autoLogoutMinutes: 15 });

    expect(res.status).toBe(403);
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
  });

  it("answers 4xx when the caller has no organization", async () => {
    vi.mocked(requireApiAdmin).mockResolvedValue({
      ...admin,
      organizationId: undefined,
    } as never);

    const res = await put({ autoLogoutMinutes: 15 });

    expect(res.status).toBe(404);
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
  });
});

describe("GET /api/admin/settings/auto-logout", () => {
  it("returns the caller's organization value", async () => {
    const res = await GET();

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ autoLogoutMinutes: 15 });
    expect(mockPrisma.organization.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { id: ORG } }),
    );
  });

  it("returns 0 when nothing is set", async () => {
    mockPrisma.organization.findUnique.mockResolvedValue({
      autoLogoutMinutes: null,
    } as never);

    const res = await GET();

    expect(await res.json()).toEqual({ autoLogoutMinutes: 0 });
  });

  it("answers 4xx when the caller has no organization", async () => {
    vi.mocked(requireApiAdmin).mockResolvedValue({
      ...admin,
      organizationId: undefined,
    } as never);

    const res = await GET();

    expect(res.status).toBe(404);
  });
});
