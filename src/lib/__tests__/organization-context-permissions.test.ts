import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
  user: { findUnique: vi.fn() },
}));

vi.mock("@/lib/prisma", () => ({ default: db }));
vi.mock("@/lib/logger");
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));

import { auth } from "@/lib/auth";
import { getOrganizationContext } from "@/lib/organization-context";
import { DEFAULT_ROLES, PERMISSIONS, getUserPermissions } from "@/lib/rbac";

function dbUser(roles: string[][], isadmin = false) {
  return {
    userid: "user-1",
    isadmin,
    isActive: true,
    departmentId: null,
    organizationId: null,
    organization: null,
    roles: roles.map((permissions) => ({ role: { permissions } })),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth.api.getSession).mockResolvedValue({
    user: { id: "user-1" },
  } as never);
});

describe("pages and API agree on a user's permissions", () => {
  it.each([
    ["no role", dbUser([])],
    ["a role with a permission that no longer exists", dbUser([["gone:away"]])],
    ["a custom role", dbUser([["kit:view"], ["kit:create"]])],
    ["an administrator", dbUser([], true)],
  ])("%s", async (_name, user) => {
    db.user.findUnique.mockResolvedValue(user);

    const ctx = await getOrganizationContext();
    const apiPermissions = await getUserPermissions("user-1");

    expect([...ctx!.permissions].sort()).toEqual([...apiPermissions].sort());
  });

  it("gives a user without any role the Standard User permissions", async () => {
    db.user.findUnique.mockResolvedValue(dbUser([]));

    const ctx = await getOrganizationContext();

    expect([...ctx!.permissions].sort()).toEqual(
      [...DEFAULT_ROLES.user.permissions].sort(),
    );
  });

  it("gives an administrator every permission", async () => {
    db.user.findUnique.mockResolvedValue(dbUser([], true));

    const ctx = await getOrganizationContext();

    expect(ctx!.permissions.size).toBe(Object.keys(PERMISSIONS).length);
  });
});
