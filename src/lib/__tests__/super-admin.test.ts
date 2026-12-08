import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Prisma } from "@prisma/client";

vi.mock("@/lib/prisma");

import prisma from "@/lib/prisma";
import { getSuperAdminEmails, isSuperAdmin } from "@/lib/super-admin";
import { TEST_CONTROL_PLANE_SECRET } from "../../../tests/setup/cloud-mode";

const mockPrisma = vi.mocked(prisma, true);

/** Make the exact-match holder lookup report this many users. */
function holders(count: number) {
  mockPrisma.$queryRaw.mockResolvedValue([{ count }]);
}

describe("getSuperAdminEmails", () => {
  const originalEnv = process.env.SUPER_ADMIN_EMAILS;

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.SUPER_ADMIN_EMAILS;
    } else {
      process.env.SUPER_ADMIN_EMAILS = originalEnv;
    }
  });

  it("trims, lower-cases and drops empty entries", () => {
    process.env.SUPER_ADMIN_EMAILS = " , A@x.io ,";
    expect(getSuperAdminEmails()).toEqual(["a@x.io"]);
  });

  it("returns an empty list when the variable is unset", () => {
    delete process.env.SUPER_ADMIN_EMAILS;
    expect(getSuperAdminEmails()).toEqual([]);
  });

  it("returns an empty list when the variable is blank", () => {
    process.env.SUPER_ADMIN_EMAILS = "  ,  ";
    expect(getSuperAdminEmails()).toEqual([]);
  });
});

describe("isSuperAdmin", () => {
  const originalEnv = process.env.SUPER_ADMIN_EMAILS;

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.$queryRaw.mockResolvedValue([]);
    delete process.env.SUPER_ADMIN_EMAILS;
  });

  afterEach(() => {
    if (originalEnv === undefined) {
      delete process.env.SUPER_ADMIN_EMAILS;
    } else {
      process.env.SUPER_ADMIN_EMAILS = originalEnv;
    }
  });

  describe("with SUPER_ADMIN_EMAILS set", () => {
    beforeEach(() => {
      process.env.SUPER_ADMIN_EMAILS = "root@x.io, ops@x.io";
    });

    it("allows a listed email that is held by exactly one user", async () => {
      holders(1);

      await expect(
        isSuperAdmin({ id: "u1", email: "root@x.io" }),
      ).resolves.toBe(true);
    });

    it("counts holders with an exact comparison and a bound email", async () => {
      process.env.SUPER_ADMIN_EMAILS = "ro_t@x.io";
      holders(1);

      await isSuperAdmin({ id: "u1", email: "ro_t@x.io" });

      expect(mockPrisma.$queryRaw).toHaveBeenCalledTimes(1);
      const query = mockPrisma.$queryRaw.mock
        .calls[0][0] as unknown as Prisma.Sql;
      expect(query.text).toContain(`lower("email") = lower($1)`);
      expect(query.text).not.toMatch(/like/i);
      expect(query.values).toEqual(["ro_t@x.io"]);
      expect(mockPrisma.user.count).not.toHaveBeenCalled();
    });

    it("matches the list case-insensitively", async () => {
      holders(1);

      await expect(
        isSuperAdmin({ id: "u1", email: "Root@X.io" }),
      ).resolves.toBe(true);
    });

    it("denies a listed email when a case-variant duplicate exists", async () => {
      holders(2);

      await expect(
        isSuperAdmin({ id: "u1", email: "root@x.io" }),
      ).resolves.toBe(false);
    });

    it("denies an email that is not listed without touching the database", async () => {
      await expect(
        isSuperAdmin({ id: "u1", email: "someone@x.io" }),
      ).resolves.toBe(false);
      expect(mockPrisma.$queryRaw).not.toHaveBeenCalled();
      expect(mockPrisma.organization.count).not.toHaveBeenCalled();
    });

    it("denies a user without an email", async () => {
      await expect(isSuperAdmin({ id: "u1", email: null })).resolves.toBe(
        false,
      );
      await expect(isSuperAdmin({ id: "u1" })).resolves.toBe(false);
    });

    it("does not fall back to the single-org rule", async () => {
      mockPrisma.organization.count.mockResolvedValue(1);

      await expect(
        isSuperAdmin({ id: "u1", email: "someone@x.io" }),
      ).resolves.toBe(false);
    });

    it("never matches an untrimmed stored email against the list", async () => {
      holders(1);

      await expect(
        isSuperAdmin({ id: "u1", email: " root@x.io" }),
      ).resolves.toBe(false);
    });
  });

  describe("with SUPER_ADMIN_EMAILS unset", () => {
    it("allows when the platform has a single organization", async () => {
      mockPrisma.organization.count.mockResolvedValue(1);

      await expect(isSuperAdmin({ id: "u1", email: "a@x.io" })).resolves.toBe(
        true,
      );
    });

    it("allows when the platform has no organization yet", async () => {
      mockPrisma.organization.count.mockResolvedValue(0);

      await expect(isSuperAdmin({ id: "u1", email: null })).resolves.toBe(true);
    });

    it("denies once a second organization exists", async () => {
      mockPrisma.organization.count.mockResolvedValue(2);

      await expect(isSuperAdmin({ id: "u1", email: "a@x.io" })).resolves.toBe(
        false,
      );
    });

    it("treats a blank list like an unset one", async () => {
      process.env.SUPER_ADMIN_EMAILS = " , ";
      mockPrisma.organization.count.mockResolvedValue(2);

      await expect(isSuperAdmin({ id: "u1", email: "a@x.io" })).resolves.toBe(
        false,
      );
    });
  });
});

describe("isSuperAdmin in cloud mode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.$queryRaw.mockResolvedValue([]);
    vi.stubEnv("CONTROL_PLANE_SECRET", TEST_CONTROL_PLANE_SECRET);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("denies when SUPER_ADMIN_EMAILS is unset, even for a single organization", async () => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", undefined);
    mockPrisma.organization.count.mockResolvedValue(1);

    await expect(isSuperAdmin({ id: "u1", email: "a@x.io" })).resolves.toBe(
      false,
    );
    expect(mockPrisma.organization.count).not.toHaveBeenCalled();
  });

  it("denies when the platform has no organization yet", async () => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", undefined);
    mockPrisma.organization.count.mockResolvedValue(0);

    await expect(isSuperAdmin({ id: "u1", email: null })).resolves.toBe(false);
  });

  it("treats a blank list like an unset one", async () => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", " , ");
    mockPrisma.organization.count.mockResolvedValue(1);

    await expect(isSuperAdmin({ id: "u1", email: "a@x.io" })).resolves.toBe(
      false,
    );
  });

  it("still allows a listed address held by exactly one user", async () => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", "Operator@Example.com");
    holders(1);

    await expect(
      isSuperAdmin({ id: "u1", email: "operator@example.com" }),
    ).resolves.toBe(true);
  });

  it("still denies an address that is not listed", async () => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", "operator@example.com");
    holders(1);

    await expect(isSuperAdmin({ id: "u1", email: "other@x.io" })).resolves.toBe(
      false,
    );
  });
});

describe("isSuperAdmin outside cloud mode", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("CONTROL_PLANE_SECRET", undefined);
    vi.stubEnv("SUPER_ADMIN_EMAILS", undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps the single-organization fallback", async () => {
    mockPrisma.organization.count.mockResolvedValue(1);

    await expect(isSuperAdmin({ id: "u1", email: "a@x.io" })).resolves.toBe(
      true,
    );
  });
});
