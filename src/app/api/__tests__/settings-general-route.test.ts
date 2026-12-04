import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-events", () => ({
  auditSettingsChange: vi.fn().mockResolvedValue(undefined),
}));

import { POST } from "@/app/api/admin/settings/general/route";
import prisma from "@/lib/prisma";
import {
  requireNotDemoMode,
  requireSuperAdmin,
  requireWritableOrg,
} from "@/lib/api-auth";
import { auditSettingsChange } from "@/lib/audit-events";

const mockPrisma = vi.mocked(prisma, true);

const post = (body: Record<string, unknown>) =>
  POST(
    createMockRequest("/api/admin/settings/general", { method: "POST", body }),
  );

const upsertedKeys = () =>
  mockPrisma.system_settings.upsert.mock.calls.map(
    ([args]) => args.where.settingKey,
  );

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireNotDemoMode).mockReturnValue(null);
  vi.mocked(requireSuperAdmin).mockResolvedValue({
    id: "admin-uuid-001",
    isAdmin: true,
    organizationId: "org-uuid-001",
    orgStatus: "active",
  });
  vi.mocked(requireWritableOrg).mockResolvedValue(undefined);
  mockPrisma.$transaction.mockImplementation((async (ops: unknown[]) =>
    Promise.all(ops)) as never);
});

describe("POST /api/admin/settings/general", () => {
  it("treats empty strings as unchanged instead of resetting to defaults", async () => {
    const res = await post({
      timezone: "",
      currency: "",
      dateFormat: "",
      defaultLanguage: "",
      companyName: "",
      companyLogo: "",
      allowSelfRegistration: true,
    });

    expect(res.status).toBe(200);
    expect(upsertedKeys()).toEqual(["allow_self_registration"]);
  });

  it("still stores a non-empty string", async () => {
    await post({ timezone: "Europe/Berlin", currency: "" });

    expect(upsertedKeys()).toEqual(["timezone"]);
    expect(mockPrisma.system_settings.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ settingValue: "Europe/Berlin" }),
      }),
    );
  });

  it("writes nothing and records no audit entry when nothing changes", async () => {
    const res = await post({ timezone: "", currency: "" });

    expect(res.status).toBe(200);
    expect(mockPrisma.system_settings.upsert).not.toHaveBeenCalled();
    expect(auditSettingsChange).not.toHaveBeenCalled();
  });
});
