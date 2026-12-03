import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  audit_logs: { create: vi.fn().mockResolvedValue({}) },
}));

vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@/lib/logger");
vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));

import {
  REDACTED,
  createAuditLog,
  isSensitiveKey,
  redactSensitive,
} from "@/lib/audit-log";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("isSensitiveKey", () => {
  it.each([
    "secret",
    "clientSecret",
    "secretAccessKey",
    "api_key",
    "apiKey",
    "Password",
    "refreshToken",
    "licencekey",
    "licenceKey",
    "license_key",
    "licencekeyHash",
  ])("flags %s", (key) => {
    expect(isSensitiveKey(key)).toBe(true);
  });

  it.each(["name", "url", "events", "keyboard", "licenceid"])(
    "does not flag %s",
    (key) => {
      expect(isSensitiveKey(key)).toBe(false);
    },
  );
});

describe("redactSensitive", () => {
  it("replaces the whole value of a sensitive key, including { from, to } pairs", () => {
    const result = redactSensitive({
      changes: {
        clientSecret: { from: "a", to: "b" },
        name: { from: "n1", to: "n2" },
      },
    });

    expect(result).toEqual({
      changes: {
        clientSecret: REDACTED,
        name: { from: "n1", to: "n2" },
      },
    });
  });

  it("redacts array elements one by one", () => {
    const result = redactSensitive({
      items: [{ token: "t1", id: 1 }, "plain", { nested: [{ password: "p" }] }],
    });

    expect(result).toEqual({
      items: [
        { token: REDACTED, id: 1 },
        "plain",
        { nested: [{ password: REDACTED }] },
      ],
    });
  });

  it("does not mutate its input", () => {
    const input = {
      secret: "s",
      nested: { apiKey: "k" },
      list: [{ token: "t" }],
    };
    const snapshot = JSON.parse(JSON.stringify(input));

    const result = redactSensitive(input);

    expect(input).toEqual(snapshot);
    expect(result).not.toBe(input);
  });

  it("leaves Dates and primitives as they are", () => {
    const date = new Date("2026-01-01T00:00:00Z");

    expect(redactSensitive({ at: date }).at).toBe(date);
    expect(redactSensitive("text")).toBe("text");
    expect(redactSensitive(null)).toBeNull();
  });
});

describe("createAuditLog", () => {
  it("never stores a sensitive value in the details column", async () => {
    await createAuditLog({
      userId: "user-1",
      action: "UPDATE",
      entity: "Webhook",
      entityId: "wh-1",
      details: { name: "x", secret: "PLAINTEXT" },
    });

    const { data } = db.audit_logs.create.mock.calls[0][0] as {
      data: { details: string };
    };
    expect(data.details).not.toContain("PLAINTEXT");
    expect(JSON.parse(data.details)).toEqual({
      name: "x",
      secret: "[redacted]",
    });
  });
});
