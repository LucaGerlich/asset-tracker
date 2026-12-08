import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  TEST_NEW_ORG_ENTITLEMENTS,
  stubCloudMode,
} from "../../../tests/setup/cloud-mode";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/org-defaults", () => ({
  seedOrgDefaults: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/tenant-limits", () => ({
  assertCapacity: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/magic-link", () => ({
  sendSetPasswordLink: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/control-plane/events", () => ({
  notifyOrgCreated: vi.fn(),
}));

import prisma from "@/lib/prisma";
import { seedOrgDefaults } from "@/lib/org-defaults";
import { assertCapacity } from "@/lib/tenant-limits";
import { sendSetPasswordLink } from "@/lib/magic-link";
import { notifyOrgCreated } from "@/lib/control-plane/events";
import { LimitError } from "@/lib/errors";
import { createOrganizationWithFirstAdmin } from "@/lib/organization-creation";

const mockPrisma = vi.mocked(prisma, true);

const ORG = {
  id: "org-1",
  name: "Acme",
  slug: "acme",
  createdAt: new Date("2026-10-12T08:00:00.000Z"),
};

const ADMIN = {
  firstname: "Ada",
  lastname: "Admin",
  email: "ada@acme.test",
};

function fakeTx() {
  return {
    organization: { create: vi.fn().mockResolvedValue(ORG) },
    user: { create: vi.fn().mockResolvedValue({ userid: "user-1" }) },
    accounts: { create: vi.fn().mockResolvedValue({}) },
  };
}

function runInTransaction(tx: ReturnType<typeof fakeTx>) {
  mockPrisma.$transaction.mockImplementationOnce((async (
    callback: (client: unknown) => unknown,
  ) => callback(tx)) as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(sendSetPasswordLink).mockResolvedValue(true);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("createOrganizationWithFirstAdmin", () => {
  it("writes organization, admin and defaults in one transaction", async () => {
    const tx = fakeTx();
    runInTransaction(tx);

    const result = await createOrganizationWithFirstAdmin({
      organization: { name: "Acme", slug: "acme" },
      admin: ADMIN,
    });

    expect(tx.organization.create).toHaveBeenCalledTimes(1);
    expect(tx.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          organizationId: "org-1",
          isadmin: true,
          canrequest: true,
          email: "ada@acme.test",
          firstname: "Ada",
          lastname: "Admin",
        }),
      }),
    );
    expect(seedOrgDefaults).toHaveBeenCalledWith("org-1", tx);
    expect(result.organization).toBe(ORG);
    expect(result.adminUserId).toBe("user-1");
  });

  it("counts the admin as a seat under the organization lock", async () => {
    const tx = fakeTx();
    runInTransaction(tx);

    await createOrganizationWithFirstAdmin({
      organization: { name: "Acme", slug: "acme" },
      admin: ADMIN,
    });

    expect(assertCapacity).toHaveBeenCalledWith(tx, "org-1", "users");
    expect(vi.mocked(assertCapacity).mock.invocationCallOrder[0]).toBeLessThan(
      tx.user.create.mock.invocationCallOrder[0],
    );
  });

  it("creates nothing and announces nothing when the seat does not fit", async () => {
    const tx = fakeTx();
    runInTransaction(tx);
    vi.mocked(assertCapacity).mockRejectedValueOnce(new LimitError("users", 0));

    await expect(
      createOrganizationWithFirstAdmin({
        organization: { name: "Acme", slug: "acme" },
        admin: ADMIN,
      }),
    ).rejects.toBeInstanceOf(LimitError);

    expect(tx.user.create).not.toHaveBeenCalled();
    expect(notifyOrgCreated).not.toHaveBeenCalled();
    expect(sendSetPasswordLink).not.toHaveBeenCalled();
  });

  it("creates a credential account when a password hash is given and sends no link", async () => {
    const tx = fakeTx();
    runInTransaction(tx);

    const result = await createOrganizationWithFirstAdmin({
      organization: { name: "Acme", slug: "acme" },
      admin: { ...ADMIN, username: "ada", passwordHash: "hashed" },
    });

    expect(tx.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ username: "ada", password: "hashed" }),
      }),
    );
    expect(tx.accounts.create).toHaveBeenCalledWith({
      data: {
        userId: "user-1",
        providerId: "credential",
        accountId: "user-1",
        password: "hashed",
      },
    });
    expect(sendSetPasswordLink).not.toHaveBeenCalled();
    expect(result.setPasswordLinkSent).toBeNull();
  });

  it("creates an admin without a password and mails a set-password link after the commit", async () => {
    const order: string[] = [];
    mockPrisma.$transaction.mockImplementationOnce((async (
      callback: (client: unknown) => unknown,
    ) => {
      const result = await callback(fakeTx());
      order.push("committed");
      return result;
    }) as never);
    vi.mocked(notifyOrgCreated).mockImplementationOnce(() => {
      order.push("announced");
    });
    vi.mocked(sendSetPasswordLink).mockImplementationOnce(async () => {
      order.push("link");
      return true;
    });

    const result = await createOrganizationWithFirstAdmin({
      organization: { name: "Acme", slug: "acme" },
      admin: ADMIN,
    });

    expect(order).toEqual(["committed", "announced", "link"]);
    expect(sendSetPasswordLink).toHaveBeenCalledWith({
      userId: "user-1",
      email: "ada@acme.test",
      userName: "Ada Admin",
      organizationName: "Acme",
    });
    expect(result.setPasswordLinkSent).toBe(true);
  });

  it("reports a failed set-password mail without failing the creation", async () => {
    runInTransaction(fakeTx());
    vi.mocked(sendSetPasswordLink).mockResolvedValueOnce(false);

    const result = await createOrganizationWithFirstAdmin({
      organization: { name: "Acme", slug: "acme" },
      admin: ADMIN,
    });

    expect(result.setPasswordLinkSent).toBe(false);
    expect(notifyOrgCreated).toHaveBeenCalledWith(ORG);
  });

  it("reports a throwing mail send as not sent", async () => {
    runInTransaction(fakeTx());
    vi.mocked(sendSetPasswordLink).mockRejectedValueOnce(new Error("db"));

    const result = await createOrganizationWithFirstAdmin({
      organization: { name: "Acme", slug: "acme" },
      admin: ADMIN,
    });

    expect(result.setPasswordLinkSent).toBe(false);
  });

  it("stores NEW_ORG_ENTITLEMENTS through createOrganization in cloud mode", async () => {
    stubCloudMode();
    const tx = fakeTx();
    runInTransaction(tx);

    await createOrganizationWithFirstAdmin({
      organization: { name: "Acme", slug: "acme" },
      admin: ADMIN,
    });

    expect(tx.organization.create.mock.calls[0][0].data.entitlements).toEqual(
      TEST_NEW_ORG_ENTITLEMENTS,
    );
  });
});
