import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");

import prisma from "@/lib/prisma";
import { getBillingContacts } from "@/lib/control-plane/billing-contact";

const mockPrisma = vi.mocked(prisma, true);

const ORG_A = "11111111-1111-4111-8111-111111111111";
const ORG_B = "22222222-2222-4222-8222-222222222222";

function admin(
  organizationId: string | null,
  userid: string,
  email: string | null,
  emailVerified = false,
) {
  return { organizationId, userid, email, emailVerified };
}

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.user.findMany.mockResolvedValue([]);
});

describe("getBillingContacts", () => {
  it("asks for active admins with an email, oldest first, in one query", async () => {
    await getBillingContacts([ORG_A, ORG_B]);

    expect(mockPrisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.user.findMany).toHaveBeenCalledWith({
      where: {
        organizationId: { in: [ORG_A, ORG_B] },
        isadmin: true,
        isActive: true,
        AND: [{ email: { not: null } }, { email: { not: "" } }],
        OR: [
          { accessExpiresAt: null },
          { accessExpiresAt: { gt: expect.any(Date) } },
        ],
      },
      orderBy: [{ creation_date: "asc" }, { userid: "asc" }],
      select: {
        organizationId: true,
        userid: true,
        email: true,
        emailVerified: true,
      },
    });
  });

  it("lets the first row of each organization win", async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      admin(ORG_A, "u-oldest", "oldest@a.test", true),
      admin(ORG_B, "u-b", "b@b.test"),
      admin(ORG_A, "u-newer", "newer@a.test"),
    ] as never);

    const contacts = await getBillingContacts([ORG_A, ORG_B]);

    expect(contacts.get(ORG_A)).toEqual({
      userId: "u-oldest",
      email: "oldest@a.test",
      emailVerified: true,
    });
    expect(contacts.get(ORG_B)).toEqual({
      userId: "u-b",
      email: "b@b.test",
      emailVerified: false,
    });
  });

  it("leaves out an organization without a qualifying admin", async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      admin(ORG_A, "u-a", "a@a.test"),
    ] as never);

    const contacts = await getBillingContacts([ORG_A, ORG_B]);

    expect(contacts.has(ORG_A)).toBe(true);
    expect(contacts.has(ORG_B)).toBe(false);
  });

  it("ignores rows without an organization or an email", async () => {
    mockPrisma.user.findMany.mockResolvedValue([
      admin(null, "u-orphan", "orphan@a.test"),
      admin(ORG_A, "u-no-mail", null),
      admin(ORG_A, "u-ok", "ok@a.test"),
    ] as never);

    const contacts = await getBillingContacts([ORG_A]);

    expect(contacts.get(ORG_A)?.userId).toBe("u-ok");
    expect(contacts.size).toBe(1);
  });

  it("does not query for an empty list", async () => {
    const contacts = await getBillingContacts([]);

    expect(contacts.size).toBe(0);
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
  });

  it("passes the expiry cut-off as the current time", async () => {
    const before = Date.now();

    await getBillingContacts([ORG_A]);

    const where = mockPrisma.user.findMany.mock.calls[0][0]?.where as {
      OR: [unknown, { accessExpiresAt: { gt: Date } }];
    };
    const cutoff = where.OR[1].accessExpiresAt.gt.getTime();
    expect(cutoff).toBeGreaterThanOrEqual(before);
    expect(cutoff).toBeLessThanOrEqual(Date.now());
  });
});
