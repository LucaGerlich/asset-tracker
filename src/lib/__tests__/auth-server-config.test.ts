import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn() }));
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn(),
  AUDIT_ACTIONS: {},
  AUDIT_ENTITIES: {},
}));

import { auth } from "@/lib/auth-server";

describe("auth server configuration", () => {
  it("reads every session from the database, so an ended one stops at once", () => {
    expect(auth.options.session).not.toHaveProperty("cookieCache");
  });

  it("does not count reading the own session, only that", () => {
    expect(auth.options.rateLimit?.customRules).toEqual({
      "/get-session": false,
    });
  });

  it("trusts no OAuth provider for account linking without a pinned tenant", () => {
    expect(auth.options.account?.accountLinking?.trustedProviders).toEqual([]);
  });
});
