import { describe, it, expect, vi, beforeEach } from "vitest";
import { createMockRequest } from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/audit-log")>();
  return { ...actual, createAuditLog: vi.fn().mockResolvedValue(undefined) };
});
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-uuid-001", name: "Test Org" },
  }),
  scopeToOrganization: vi.fn(
    (where: Record<string, unknown>, organizationId?: string | null) => ({
      ...where,
      organizationId: organizationId ?? null,
    }),
  ),
}));
vi.mock("@/lib/encryption", () => ({
  encrypt: (value: string) => `enc:${value}`,
  decrypt: (value: string) => value,
}));
vi.mock("@/lib/url-validation", () => ({
  validateStorageEndpoint: vi.fn().mockResolvedValue({ valid: true }),
}));
vi.mock("@/lib/api-keys", () => ({
  generateApiKey: vi
    .fn()
    .mockResolvedValue({ key: "at_secret", prefix: "at_pre", hash: "h" }),
}));
vi.mock("@/lib/rbac", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/rbac")>();
  return {
    ...actual,
    hasPermission: vi.fn(),
    getUserPermissions: vi.fn().mockResolvedValue(new Set(["asset:view"])),
  };
});
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ success: true }),
  rateLimiters: { passwordReset: {} },
}));
vi.mock("@/lib/email", () => ({
  sendEmail: vi.fn().mockResolvedValue({ success: true }),
  queueEmail: vi.fn().mockResolvedValue(undefined),
  renderTemplate: vi.fn(() => "<p></p>"),
  emailTemplates: { passwordReset: { html: "", subject: "Reset" } },
}));
vi.mock("@/lib/url", () => ({ getBaseUrl: () => "https://app.example.test" }));
vi.mock("@/lib/auth-utils", () => ({
  hashPassword: vi.fn().mockResolvedValue("hashed"),
  setUserPassword: vi.fn().mockResolvedValue(undefined),
  setUserPasswordHashed: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
// The retention route stores its settings in a JSON file; never touch disk.
vi.mock("@/lib/gdpr-settings", () => ({
  getGDPRSettings: vi.fn(),
  saveGDPRSettings: vi.fn((settings: Record<string, unknown>) => settings),
}));
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));

import { POST as saveGeneral } from "@/app/api/admin/settings/general/route";
import { PUT as saveSso } from "@/app/api/admin/settings/sso/route";
import {
  PUT as saveStorage,
  DELETE as removeStorage,
} from "@/app/api/admin/settings/storage/route";
import { PUT as saveRetention } from "@/app/api/admin/gdpr/retention/route";
import { GET as exportUser } from "@/app/api/admin/gdpr/export/[userId]/route";
import { POST as createKey } from "@/app/api/admin/api-keys/route";
import { DELETE as revokeKey } from "@/app/api/admin/api-keys/[id]/route";
import { POST as forgotPassword } from "@/app/api/auth/forgot-password/route";
import { POST as resetPassword } from "@/app/api/auth/reset-password/route";
import { POST as setPassword } from "@/app/api/auth/set-password/route";
import { PUT as updateUser } from "@/app/api/user/route";
import prisma from "@/lib/prisma";
import { createAuditLog } from "@/lib/audit-log";
import { auditFailedSignIn } from "@/lib/audit-events";

const mockPrisma = vi.mocked(prisma, true);
const mockAudit = vi.mocked(createAuditLog);

const ADMIN_ID = "admin-uuid-001";
const TARGET_ID = "user-own";
const KEY_ID = "key-1";
const SET_PASSWORD_TOKEN = "3f6b0f0e-8f4e-4c55-9d4b-0b5a8f2e7c11";

// Values that must never show up in an audit entry.
const SECRET = "sentinel-secret-value-9f3a";
const PASSWORD = "sentinel-password-12345";

interface Case {
  name: string;
  run: () => Promise<Response>;
  expected: {
    userId: string | null;
    action: string;
    entity: string;
    entityId: string | null;
    details: Record<string, unknown>;
  };
}

const json = (path: string, method: string, body?: Record<string, unknown>) =>
  createMockRequest(path, { method, body });

const cases: Case[] = [
  {
    name: "general settings",
    run: () =>
      saveGeneral(
        json("/api/admin/settings/general", "POST", {
          companyName: SECRET,
          enableDemoMode: false,
          requireStrongPasswords: true,
          allowSelfRegistration: false,
          maintenanceMode: false,
          autoLogoutMinutes: 30,
        }),
      ),
    expected: {
      userId: ADMIN_ID,
      action: "UPDATE",
      entity: "settings",
      entityId: null,
      details: {
        section: "general",
        changedKeys: [
          "company_name",
          "company_logo",
          "timezone",
          "date_format",
          "currency",
          "default_language",
          "demo_mode",
          "auto_logout_minutes",
          "require_strong_passwords",
          "allow_self_registration",
          "maintenance_mode",
        ],
      },
    },
  },
  {
    name: "SSO settings",
    run: () =>
      saveSso(
        json("/api/admin/settings/sso", "PUT", {
          settings: [
            { key: "sso.clientId", value: SECRET },
            { key: "sso.clientSecret", value: SECRET },
          ],
        }),
      ),
    expected: {
      userId: ADMIN_ID,
      action: "UPDATE",
      entity: "settings",
      entityId: null,
      details: {
        section: "sso",
        changedKeys: ["sso.clientId", "sso.clientSecret"],
      },
    },
  },
  {
    name: "storage save",
    run: () =>
      saveStorage(
        json("/api/admin/settings/storage", "PUT", {
          endpoint: "https://s3.example.test",
          bucket: SECRET,
          accessKey: SECRET,
          secretKey: SECRET,
        }),
      ),
    expected: {
      userId: ADMIN_ID,
      action: "UPDATE",
      entity: "settings",
      entityId: null,
      details: {
        section: "storage",
        changedKeys: ["endpoint", "bucket", "region", "accessKey", "secretKey"],
      },
    },
  },
  {
    name: "storage removal",
    run: () => removeStorage(),
    expected: {
      userId: ADMIN_ID,
      action: "UPDATE",
      entity: "settings",
      entityId: null,
      details: { section: "storage", changedKeys: ["storageConfig"] },
    },
  },
  {
    name: "GDPR retention",
    run: () =>
      saveRetention(
        json("/api/admin/gdpr/retention", "PUT", {
          auditLogRetentionDays: 777,
          deletedUserRetentionDays: 888,
          exportRetentionDays: 999,
        }),
      ),
    expected: {
      userId: ADMIN_ID,
      action: "UPDATE",
      entity: "settings",
      entityId: null,
      details: {
        section: "gdpr_retention",
        changedKeys: [
          "auditLogRetentionDays",
          "deletedUserRetentionDays",
          "exportRetentionDays",
        ],
      },
    },
  },
  {
    name: "GDPR export",
    run: () =>
      exportUser(new Request("http://localhost/api/admin/gdpr/export/x"), {
        params: Promise.resolve({ userId: TARGET_ID }),
      }),
    expected: {
      userId: ADMIN_ID,
      action: "EXPORT",
      entity: "gdpr",
      entityId: TARGET_ID,
      details: { targetUserId: TARGET_ID },
    },
  },
  {
    name: "API key creation",
    run: () =>
      createKey(
        json("/api/admin/api-keys", "POST", {
          name: "CI key",
          scopes: ["asset:view"],
        }),
      ),
    expected: {
      userId: ADMIN_ID,
      action: "CREATE",
      entity: "api_key",
      entityId: KEY_ID,
      details: { keyId: KEY_ID, name: "CI key", scopes: ["asset:view"] },
    },
  },
  {
    name: "API key revocation",
    run: () =>
      revokeKey(json("/api/admin/api-keys/x", "DELETE"), {
        params: Promise.resolve({ id: KEY_ID }),
      }),
    expected: {
      userId: ADMIN_ID,
      action: "DELETE",
      entity: "api_key",
      entityId: KEY_ID,
      details: { keyId: KEY_ID, name: "CI key", scopes: ["asset:view"] },
    },
  },
  {
    name: "password reset request for an existing account",
    run: () =>
      forgotPassword(
        json("/api/auth/forgot-password", "POST", { email: "u@example.com" }),
      ),
    expected: {
      userId: "reset-user",
      action: "PASSWORD_CHANGE",
      entity: "user",
      entityId: "reset-user",
      details: { reason: "password_reset_requested" },
    },
  },
  {
    name: "password reset",
    run: () =>
      resetPassword(
        json("/api/auth/reset-password", "POST", {
          token: SECRET,
          email: "u@example.com",
          password: PASSWORD,
        }),
      ),
    expected: {
      userId: "reset-user",
      action: "PASSWORD_CHANGE",
      entity: "user",
      entityId: "reset-user",
      details: { reason: "password_reset" },
    },
  },
  {
    name: "password set",
    run: () =>
      setPassword(
        json("/api/auth/set-password", "POST", {
          token: SET_PASSWORD_TOKEN,
          password: PASSWORD,
        }),
      ),
    expected: {
      userId: "invited-user",
      action: "PASSWORD_CHANGE",
      entity: "user",
      entityId: "invited-user",
      details: { reason: "password_set" },
    },
  },
  {
    name: "user edit",
    run: () =>
      updateUser(
        json("/api/user", "PUT", {
          userid: TARGET_ID,
          firstname: SECRET,
          password: PASSWORD,
        }),
      ),
    expected: {
      userId: ADMIN_ID,
      action: "UPDATE",
      entity: "user",
      entityId: TARGET_ID,
      details: { changedKeys: ["firstname", "password"] },
    },
  },
];

beforeEach(async () => {
  vi.clearAllMocks();
  const { requireApiAdmin, requireApiAuth, requireSuperAdmin } =
    await import("@/lib/api-auth");
  const admin = {
    id: ADMIN_ID,
    isAdmin: true,
    organizationId: "org-uuid-001",
    orgStatus: "active" as const,
  };
  vi.mocked(requireApiAdmin).mockResolvedValue(admin as never);
  vi.mocked(requireApiAuth).mockResolvedValue(admin as never);
  vi.mocked(requireSuperAdmin).mockResolvedValue(admin as never);

  mockPrisma.organizationStorageConfig.findUnique.mockResolvedValue(null);
  mockPrisma.user.findUnique.mockImplementation((async ({
    where,
  }: {
    where: { userid?: string };
  }) => {
    if (where.userid === TARGET_ID)
      return { userid: TARGET_ID, organizationId: "org-uuid-001" };
    if (where.userid === "invited-user") return { isActive: true };
    return null;
  }) as never);
  mockPrisma.user.findFirst.mockImplementation((async ({
    where,
  }: {
    where: { userid?: string; email?: string };
  }) => {
    if (where.email) return { userid: "reset-user", email: where.email };
    if (where.userid === TARGET_ID)
      return {
        change_date: new Date(),
        email: null,
        username: "member",
      };
    return null;
  }) as never);
  mockPrisma.user.update.mockResolvedValue({
    userid: TARGET_ID,
    organizationId: "org-uuid-001",
  } as never);
  mockPrisma.apiKey.create.mockResolvedValue({
    id: KEY_ID,
    name: "CI key",
    keyPrefix: "at_pre",
    scopes: ["asset:view"],
    expiresAt: null,
    createdAt: new Date(),
  } as never);
  mockPrisma.apiKey.findFirst.mockResolvedValue({
    id: KEY_ID,
    name: "CI key",
    scopes: ["asset:view"],
  } as never);
  mockPrisma.verification.findFirst.mockImplementation((async ({
    where,
  }: {
    where: { identifier: unknown };
  }) =>
    typeof where.identifier === "string"
      ? {
          identifier: where.identifier,
          value: "digest",
          expiresAt: new Date(Date.now() + 60_000),
        }
      : {
          id: "ver-1",
          identifier: "set-password:invited-user",
          value: "digest",
          expiresAt: new Date(Date.now() + 60_000),
        }) as never);
});

describe("security-relevant actions write an audit entry", () => {
  it.each(cases)(
    "$name: exact entry, no request values",
    async ({ run, expected }) => {
      const res = await run();

      expect(res.status).toBeLessThan(300);
      expect(mockAudit).toHaveBeenCalledTimes(1);
      expect(mockAudit).toHaveBeenCalledWith(expected);

      const serialized = JSON.stringify(mockAudit.mock.calls[0][0].details);
      expect(serialized).not.toContain(SECRET);
      expect(serialized).not.toContain(PASSWORD);
    },
  );

  it("writes no entry when a password reset is requested for an unknown address", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(null);

    const res = await forgotPassword(
      json("/api/auth/forgot-password", "POST", {
        email: "nobody@example.com",
      }),
    );

    expect(res.status).toBe(200);
    expect(mockAudit).not.toHaveBeenCalled();
  });
});

describe("auditFailedSignIn", () => {
  it("records a failed sign-in of an existing account", async () => {
    await auditFailedSignIn("user-1", false);

    expect(mockAudit).toHaveBeenCalledTimes(1);
    expect(mockAudit).toHaveBeenCalledWith({
      userId: "user-1",
      action: "LOGIN_FAILED",
      entity: "user",
      entityId: "user-1",
      details: { reason: "invalid_credentials" },
    });
  });

  it("records the lock when the attempt engaged it", async () => {
    await auditFailedSignIn("user-1", true);

    expect(mockAudit).toHaveBeenCalledTimes(2);
    expect(mockAudit).toHaveBeenLastCalledWith({
      userId: "user-1",
      action: "SECURITY_ALERT",
      entity: "user",
      entityId: "user-1",
      details: { reason: "account_locked" },
    });
  });

  it("records an unknown account without a user id and never a lock", async () => {
    await auditFailedSignIn(null, true);

    expect(mockAudit).toHaveBeenCalledTimes(1);
    expect(mockAudit).toHaveBeenCalledWith({
      userId: null,
      action: "LOGIN_FAILED",
      entity: "user",
      entityId: null,
      details: { reason: "invalid_credentials" },
    });
  });
});
