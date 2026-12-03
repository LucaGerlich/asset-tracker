import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/user-email-query", () => ({
  findUserByEmailInsensitive: vi.fn(),
}));

import prisma from "@/lib/prisma";
import {
  findUserByLoginIdentifier,
  lockoutKeyFor,
} from "@/lib/login-identifier";
import { findUserByEmailInsensitive } from "@/lib/user-email-query";

const mockPrisma = vi.mocked(prisma, true);
const mockByEmail = vi.mocked(findUserByEmailInsensitive);

const select = { userid: true, email: true } as const;

type LookupArgs = { where: { email?: string; username?: string } };

beforeEach(() => {
  vi.resetAllMocks();
  mockByEmail.mockResolvedValue(null);
});

describe("lockoutKeyFor", () => {
  it("uses the stored email of the user, lowercased and trimmed", () => {
    expect(lockoutKeyFor("jane", { email: " Jane@X.de " })).toBe("jane@x.de");
  });

  it("gives every spelling of one address the same key", () => {
    const keys = ["Admin@X.de", "admin@x.de", " ADMIN@x.DE "].map((typed) =>
      lockoutKeyFor(typed, null),
    );
    expect(new Set(keys)).toEqual(new Set(["admin@x.de"]));
  });

  it("falls back to the typed identifier for an unknown user", () => {
    expect(lockoutKeyFor("Nobody", null)).toBe("nobody");
    expect(lockoutKeyFor("Nobody", { email: null })).toBe("nobody");
  });
});

describe("findUserByLoginIdentifier", () => {
  it("prefers the email match over a user whose username equals it", async () => {
    mockByEmail.mockResolvedValue({ userid: "victim", organizationId: null });
    mockPrisma.user.findFirst.mockImplementation((async ({
      where,
    }: {
      where: { userid?: string; username?: string };
    }) =>
      where.userid === "victim"
        ? { userid: "victim" }
        : where.username === "victim@example.com"
          ? { userid: "attacker" }
          : null) as never);

    const user = await findUserByLoginIdentifier("victim@example.com", select);

    expect(user).toEqual({ userid: "victim" });
  });

  it("finds the user when the email is typed in another capitalisation", async () => {
    mockByEmail.mockResolvedValue({ userid: "u1", organizationId: null });
    mockPrisma.user.findFirst.mockResolvedValue({
      userid: "u1",
      email: "admin@x.de",
    } as never);

    const user = await findUserByLoginIdentifier("Admin@X.de", select);

    expect(mockByEmail).toHaveBeenCalledWith("Admin@X.de");
    expect(user).toEqual({ userid: "u1", email: "admin@x.de" });
  });

  it("passes addresses with _ or % to the exact matcher unchanged", async () => {
    await findUserByLoginIdentifier("a_b%c@x.io", select);
    expect(mockByEmail).toHaveBeenCalledWith("a_b%c@x.io");
  });

  it("falls back to the username when no email matches", async () => {
    mockPrisma.user.findFirst.mockImplementation((async ({
      where,
    }: LookupArgs) =>
      where.username === "jane" ? { userid: "jane" } : null) as never);

    const user = await findUserByLoginIdentifier("jane", select);

    expect(user).toEqual({ userid: "jane" });
    expect(mockPrisma.user.findFirst).toHaveBeenCalledTimes(1);
  });

  it("returns null when nothing matches", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(null);
    expect(await findUserByLoginIdentifier("nobody", select)).toBeNull();
  });
});
