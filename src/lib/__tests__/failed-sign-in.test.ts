import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/account-lockout", () => ({
  recordFailedAttempt: vi.fn(),
}));
vi.mock("@/lib/login-identifier", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/login-identifier")>();
  return { ...actual, findUserByLoginIdentifier: vi.fn() };
});
vi.mock("@/lib/audit-log", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/audit-log")>();
  return { ...actual, createAuditLog: vi.fn().mockResolvedValue(undefined) };
});
vi.mock("@/lib/suspicious-activity", () => ({
  recordLoginAttempt: vi.fn(),
}));

import { handleFailedSignIn } from "@/lib/failed-sign-in";
import { recordFailedAttempt } from "@/lib/account-lockout";
import { findUserByLoginIdentifier } from "@/lib/login-identifier";
import { createAuditLog } from "@/lib/audit-log";
import { recordLoginAttempt } from "@/lib/suspicious-activity";

const mockRecord = vi.mocked(recordFailedAttempt);
const mockFind = vi.mocked(findUserByLoginIdentifier);
const mockAudit = vi.mocked(createAuditLog);

const headers = new Headers({ "user-agent": "test-agent" });

beforeEach(() => {
  vi.clearAllMocks();
  mockRecord.mockResolvedValue({ locked: false, attemptsRemaining: 4 });
});

describe("handleFailedSignIn", () => {
  it("records an unknown identifier under its lowercased value and audits without a user id", async () => {
    mockFind.mockResolvedValue(null);

    await handleFailedSignIn("  Nobody@Example.com ", headers);

    expect(mockRecord).toHaveBeenCalledWith("nobody@example.com");
    expect(mockAudit).toHaveBeenCalledTimes(1);
    expect(mockAudit).toHaveBeenCalledWith({
      userId: null,
      action: "LOGIN_FAILED",
      entity: "user",
      entityId: null,
      details: { reason: "invalid_credentials" },
    });
    expect(recordLoginAttempt).toHaveBeenCalledWith(
      null,
      expect.any(String),
      "test-agent",
      false,
    );
  });

  it("records a known user under the account's email whatever the typed spelling", async () => {
    mockFind.mockResolvedValue({
      userid: "user-1",
      email: "jane@example.com",
    } as never);

    await handleFailedSignIn("JANE@Example.COM", headers);

    expect(mockRecord).toHaveBeenCalledWith("jane@example.com");
    expect(mockAudit).toHaveBeenCalledTimes(1);
    expect(mockAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "user-1",
        action: "LOGIN_FAILED",
        entityId: "user-1",
      }),
    );
  });

  it("writes one lock alert when the attempt engages the lock", async () => {
    mockFind.mockResolvedValue({
      userid: "user-1",
      email: "jane@example.com",
    } as never);
    mockRecord.mockResolvedValue({ locked: true, attemptsRemaining: 0 });

    await handleFailedSignIn("jane@example.com", headers);

    const alerts = mockAudit.mock.calls.filter(
      ([entry]) => entry.action === "SECURITY_ALERT",
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0][0]).toEqual({
      userId: "user-1",
      action: "SECURITY_ALERT",
      entity: "user",
      entityId: "user-1",
      details: { reason: "account_locked" },
    });
  });

  it("works without request headers", async () => {
    mockFind.mockResolvedValue(null);

    await handleFailedSignIn("x@example.com", undefined);

    expect(recordLoginAttempt).toHaveBeenCalledWith(
      null,
      "unknown",
      "unknown",
      false,
    );
  });
});
