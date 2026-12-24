import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactElement, ReactNode } from "react";

/**
 * Server pages hand their client components one boolean per action, derived
 * from the permission the matching API route checks. Each page runs for real
 * (with the real page guard); only the data and the client components are
 * stubbed, and the props they receive are read from the returned elements.
 */

const state = vi.hoisted(() => ({
  isAdmin: false,
  permissions: [] as string[],
}));

vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn(async () => ({
    userId: "viewer-1",
    isAdmin: state.isAdmin,
    permissions: new Set(state.permissions),
    organization: { id: "org-1" },
    entitlements: { features: [], maxAssets: null, maxUsers: null },
  })),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND");
  },
}));

vi.mock("@/components/Breadcrumb", () => ({ default: () => null }));

vi.mock("@/app/approvals/ui/ApprovalsPageClient", () => ({
  default: function ApprovalsPageClient() {
    return null;
  },
}));

vi.mock("@/app/reservations/data", () => ({
  getReservations: vi.fn(async () => []),
}));

vi.mock("@/app/user/[id]/ui/UserResources", () => ({
  default: function UserResources() {
    return null;
  },
}));

vi.mock("@/lib/data", () => ({
  getUserById: vi.fn(async (id: string) => ({
    userid: id,
    firstname: "Ada",
    lastname: "Byron",
  })),
  getUserAssets: vi.fn(async () => []),
  getAssets: vi.fn(async () => []),
  getStatus: vi.fn(async () => []),
  getAccessories: vi.fn(async () => []),
  getUserAccessoires: vi.fn(async () => []),
  getLicences: vi.fn(async () => []),
}));

vi.mock("@/lib/prisma", () => ({
  default: {
    userRole: { findMany: vi.fn(async () => []) },
    assetCheckout: { findMany: vi.fn(async () => []) },
    audit_logs: { findMany: vi.fn(async () => []) },
  },
}));

import ApprovalsPage from "@/app/approvals/page";
import ReservationsPage from "@/app/reservations/page";
import { getReservations } from "@/app/reservations/data";
import UserPage from "@/app/user/[id]/page";

const params = (id: string) => ({ params: Promise.resolve({ id }) });

/** Every link target the returned tree renders. */
function linksOf(tree: ReactNode): string[] {
  if (Array.isArray(tree)) return tree.flatMap(linksOf);
  if (!tree || typeof tree !== "object" || !("props" in tree)) return [];
  const { href, children } = (tree as ReactElement).props as {
    href?: unknown;
    children?: ReactNode;
  };
  return [...(typeof href === "string" ? [href] : []), ...linksOf(children)];
}

/** Props of the first element rendered by the named component. */
function propsOf(tree: ReactNode, name: string): Record<string, unknown> {
  const queue: ReactNode[] = [tree];
  while (queue.length > 0) {
    const node = queue.shift();
    if (Array.isArray(node)) {
      queue.push(...node);
      continue;
    }
    if (!node || typeof node !== "object" || !("props" in node)) continue;
    const element = node as ReactElement<{ children?: ReactNode }>;
    if (typeof element.type === "function" && element.type.name === name) {
      return element.props as Record<string, unknown>;
    }
    queue.push(element.props.children);
  }
  throw new Error(`${name} is not rendered`);
}

function viewer(permissions: string[], isAdmin = false) {
  state.permissions = permissions;
  state.isAdmin = isAdmin;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("approvals page", () => {
  it("lets a role with the approval permission decide, per item type it may hand out", async () => {
    viewer([
      "reservation:view",
      "reservation:approve",
      "asset:assign",
      "license:assign",
      "accessory:edit",
    ]);

    const props = propsOf(await ApprovalsPage(), "ApprovalsPageClient");

    expect(props.canDecide).toBe(true);
    expect(props.handOutTypes).toEqual(["asset", "licence", "accessory"]);
  });

  it("offers no decision without the approval permission", async () => {
    viewer(["reservation:view", "asset:assign"]);

    const props = propsOf(await ApprovalsPage(), "ApprovalsPageClient");

    expect(props.canDecide).toBe(false);
  });
});

describe("reservations page", () => {
  it.each([
    [true, ["reservation:view", "reservation:approve"]],
    [false, ["reservation:view"]],
  ])("shows everyone's reservations: %s", async (canApprove, permissions) => {
    viewer(permissions);

    await ReservationsPage();

    expect(getReservations).toHaveBeenCalledWith({
      userId: "viewer-1",
      canApprove,
      organizationId: "org-1",
    });
  });
});

describe("user page", () => {
  it("offers no assignment or profile action to a view-only role", async () => {
    viewer(["user:view"]);

    const tree = await UserPage(params("user-2"));

    expect(propsOf(tree, "UserResources")).toMatchObject({
      canAssignAccessories: false,
      canAssignLicences: false,
    });
    expect(linksOf(tree)).not.toContain("/user/user-2/edit");
    expect(linksOf(tree)).not.toContain("/user/user-2/settings");
  });

  it("offers licence actions with license:assign", async () => {
    viewer(["user:view", "license:assign"]);

    const tree = await UserPage(params("user-2"));

    expect(propsOf(tree, "UserResources")).toMatchObject({
      canAssignAccessories: false,
      canAssignLicences: true,
    });
  });

  it.each([
    ["their own profile", "viewer-1", false],
    ["an administrator", "user-2", true],
  ])("offers editing on %s", async (_name, id, isAdmin) => {
    viewer(["user:view"], isAdmin);

    const tree = await UserPage(params(id));

    expect(linksOf(tree)).toContain(`/user/${id}/edit`);
    expect(linksOf(tree)).toContain(`/user/${id}/settings`);
  });
});
