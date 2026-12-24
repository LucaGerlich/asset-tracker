import { describe, it, expect, vi, beforeEach } from "vitest";
import { isValidElement, type ReactNode } from "react";

vi.mock("@/lib/prisma");
vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), notFound: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-1" } }),
}));
vi.mock("@/components/Breadcrumb", () => ({ default: () => null }));
vi.mock("../user/[id]/settings/ui/UserSettingsClient", () => ({
  default: function UserSettingsClient() {
    return null;
  },
}));
vi.mock("../user/[id]/settings/ui/MfaSettings", () => ({
  default: function MfaSettings() {
    return null;
  },
}));
vi.mock("../user/[id]/settings/ui/NotificationPreferences", () => ({
  default: function NotificationPreferences() {
    return null;
  },
}));
vi.mock("../user/[id]/settings/ui/ChangePasswordSection", () => ({
  default: function ChangePasswordSection() {
    return null;
  },
}));
vi.mock("../user/[id]/settings/ui/ReportSubscriptions", () => ({
  default: function ReportSubscriptions() {
    return null;
  },
}));
vi.mock("../user/[id]/settings/SessionManagement", () => ({
  default: function SessionManagement() {
    return null;
  },
}));

import Page from "../user/[id]/settings/page";
import prisma from "@/lib/prisma";
import { auth } from "@/lib/auth";

const mockPrisma = vi.mocked(prisma, true);

const SELF_SERVICE = [
  "UserSettingsClient",
  "NotificationPreferences",
  "ReportSubscriptions",
  "ChangePasswordSection",
  "MfaSettings",
  "SessionManagement",
];

/** Every component in the tree, with its props. */
function componentsOf(node: ReactNode): Map<string, Record<string, unknown>> {
  const found = new Map<string, Record<string, unknown>>();
  const walk = (child: ReactNode) => {
    if (Array.isArray(child)) return child.forEach(walk);
    if (!isValidElement<{ children?: ReactNode }>(child)) return;
    if (typeof child.type === "function") {
      found.set(child.type.name, child.props as Record<string, unknown>);
    }
    walk(child.props.children);
  };
  walk(node);
  return found;
}

const open = async (id: string) =>
  componentsOf(await Page({ params: Promise.resolve({ id }) }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(auth.api.getSession).mockResolvedValue({
    user: { id: "viewer-1", isadmin: true },
  } as never);
  mockPrisma.user.findFirst.mockResolvedValue({
    userid: "viewer-1",
    firstname: "Vera",
    lastname: "Viewer",
    authProvider: "ldap",
  } as never);
  mockPrisma.user_preferences.findUnique.mockResolvedValue(null);
});

describe("user settings page", () => {
  it("shows no self-service block on another user's page", async () => {
    const shown = await open("user-2");

    for (const name of SELF_SERVICE) expect(shown.has(name)).toBe(false);
  });

  it("shows all of them on one's own page", async () => {
    const shown = await open("viewer-1");

    for (const name of SELF_SERVICE) expect(shown.has(name)).toBe(true);
  });

  it.each([
    [1, true],
    [0, false],
  ])(
    "asks for the password before two-factor changes when the account has %i",
    async (credentials, requiresPassword) => {
      mockPrisma.accounts.count.mockResolvedValue(credentials);

      const shown = await open("viewer-1");

      expect(shown.get("MfaSettings")?.requiresPassword).toBe(requiresPassword);
      expect(mockPrisma.accounts.count).toHaveBeenCalledWith({
        where: {
          userId: "viewer-1",
          providerId: "credential",
          password: { not: null },
        },
      });
    },
  );
});
