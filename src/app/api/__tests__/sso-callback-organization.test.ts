import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { stubCloudMode } from "../../../../tests/setup/cloud-mode";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { LOGIN: "LOGIN" },
  AUDIT_ENTITIES: { USER: "user" },
}));
vi.mock("@/lib/sso", () => ({
  exchangeOidcCode: vi.fn().mockResolvedValue({
    sub: "sub-1",
    email: "jane@example.com",
    emailVerified: true,
    username: "jane",
  }),
}));
vi.mock("bcryptjs", () => ({
  default: { hash: vi.fn().mockResolvedValue("hashed") },
}));

import { GET } from "@/app/api/auth/callback/oidc/route";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);

const callback = () =>
  GET(
    new Request(
      "http://localhost:3000/api/auth/callback/oidc?code=abc&state=s1",
      { headers: { cookie: "oidc_state=s1" } },
    ),
  );

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.user.findFirst.mockResolvedValue(null);
  mockPrisma.user.create.mockResolvedValue({ userid: "u-1" } as never);
  mockPrisma.system_settings.upsert.mockResolvedValue({} as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("OIDC callback sign-up without an organization", () => {
  it("refuses to create an organization-less user in cloud mode", async () => {
    stubCloudMode();

    const res = await callback();

    expect(res.headers.get("location")).toContain(
      "/login?error=organization_required",
    );
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
  });

  it("still creates the user outside cloud mode", async () => {
    const res = await callback();

    expect(res.headers.get("location")).toContain("/api/auth/sso-login");
    expect(mockPrisma.user.create).toHaveBeenCalledTimes(1);
  });
});
