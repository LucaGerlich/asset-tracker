import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/gdpr-settings", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/gdpr-settings")>()),
  getGDPRSettings: vi.fn(),
  saveAuditLogRetentionDays: vi.fn(),
}));

import { GET, PUT } from "@/app/api/admin/gdpr/retention/route";
import {
  requireApiAdmin,
  requireSuperAdmin,
  requireWritableOrg,
} from "@/lib/api-auth";
import {
  getGDPRSettings,
  saveAuditLogRetentionDays,
} from "@/lib/gdpr-settings";
import { ForbiddenError } from "@/lib/errors";

const settings = {
  auditLogRetentionDays: 365,
  updatedAt: null,
  legacyUnapplied: false,
};

const put = (body: Record<string, unknown>) =>
  PUT(createMockRequest("/api/admin/gdpr/retention", { method: "PUT", body }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireSuperAdmin).mockResolvedValue({
    id: "admin-uuid-001",
    isAdmin: true,
    organizationId: "org-uuid-001",
    orgStatus: "active",
  });
  vi.mocked(getGDPRSettings).mockResolvedValue(settings);
  vi.mocked(saveAuditLogRetentionDays).mockResolvedValue({
    auditLogRetentionDays: 30,
    updatedAt: "2026-12-04T00:00:00.000Z",
  });
});

describe("PUT /api/admin/gdpr/retention", () => {
  // The setting is shared by the whole deployment and the retention cron
  // applies it to every organization's audit logs.
  it("answers 403 and saves nothing for an organization admin", async () => {
    vi.mocked(requireSuperAdmin).mockRejectedValue(
      new ForbiddenError("not_super_admin", "Super-admin access required"),
    );

    const { status, body } = await parseResponse<{ code: string }>(
      await put({ auditLogRetentionDays: 60 }),
    );

    expect(status).toBe(403);
    expect(body.code).toBe("not_super_admin");
    expect(saveAuditLogRetentionDays).not.toHaveBeenCalled();
  });

  it("saves the value for a super-admin", async () => {
    const res = await put({ auditLogRetentionDays: 30 });

    expect(res.status).toBe(200);
    expect(requireSuperAdmin).toHaveBeenCalled();
    expect(requireWritableOrg).toHaveBeenCalled();
    expect(saveAuditLogRetentionDays).toHaveBeenCalledWith(30);
  });

  it.each([29, 3651, 0, -5, 90.5, "90", null])(
    "rejects %s with 400",
    async (value) => {
      const res = await put({ auditLogRetentionDays: value });

      expect(res.status).toBe(400);
      expect(saveAuditLogRetentionDays).not.toHaveBeenCalled();
    },
  );

  it("accepts the bounds 30 and 3650", async () => {
    expect((await put({ auditLogRetentionDays: 30 })).status).toBe(200);
    expect((await put({ auditLogRetentionDays: 3650 })).status).toBe(200);
  });
});

describe("GET /api/admin/gdpr/retention", () => {
  it("stays readable by organization admins", async () => {
    const res = await GET();

    expect(res.status).toBe(200);
    expect(requireApiAdmin).toHaveBeenCalled();
    expect(requireSuperAdmin).not.toHaveBeenCalled();
  });
});
