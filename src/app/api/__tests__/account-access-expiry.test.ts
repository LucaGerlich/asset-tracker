import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("next/headers", () => ({
  headers: vi.fn().mockResolvedValue(new Headers()),
}));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`redirect:${to}`);
  }),
}));
vi.mock("@/lib/api-keys", () => ({ validateApiKey: vi.fn() }));

import { headers } from "next/headers";
import { auth } from "@/lib/auth";
import prisma from "@/lib/prisma";
import { validateApiKey } from "@/lib/api-keys";
import { getAuthUser } from "@/lib/api-auth";
import { requireAuth } from "@/lib/auth-guards";
import { getOrganizationContext } from "@/lib/organization-context";
import { mayUseAccount } from "@/lib/user-status";

const mockPrisma = vi.mocked(prisma, true);
const PAST = new Date(Date.now() - 60_000);
const FUTURE = new Date(Date.now() + 3_600_000);

const row = (accessExpiresAt: Date | null) => ({
  userid: "user-1",
  firstname: "Jane",
  lastname: "Doe",
  isadmin: false,
  canrequest: true,
  organizationId: null,
  isActive: true,
  accessExpiresAt,
  organization: null,
  roles: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(headers).mockResolvedValue(new Headers() as never);
  vi.mocked(auth.api.getSession).mockResolvedValue({
    user: { id: "user-1" },
    session: {},
  } as never);
});

describe("mayUseAccount", () => {
  it("refuses a deactivated account and one past its expiry", () => {
    expect(mayUseAccount({ isActive: false, accessExpiresAt: null })).toBe(
      false,
    );
    expect(mayUseAccount({ isActive: true, accessExpiresAt: PAST })).toBe(
      false,
    );
    expect(mayUseAccount({ isActive: true, accessExpiresAt: FUTURE })).toBe(
      true,
    );
    expect(mayUseAccount({ isActive: true, accessExpiresAt: null })).toBe(true);
  });
});

describe("an account past its expiry", () => {
  beforeEach(() => {
    mockPrisma.user.findUnique.mockResolvedValue(row(PAST) as never);
  });

  it("gets no API access with a session", async () => {
    await expect(getAuthUser()).rejects.toThrow("Unauthorized");
  });

  it("gets no API access with a key", async () => {
    vi.mocked(headers).mockResolvedValue(
      new Headers({ authorization: "Bearer at_live_x" }) as never,
    );
    vi.mocked(validateApiKey).mockResolvedValue({
      id: "key-1",
      scopes: [],
      user: row(PAST),
    } as never);
    await expect(getAuthUser()).rejects.toThrow("Unauthorized");
  });

  it("has no organization context", async () => {
    expect(await getOrganizationContext()).toBeNull();
  });

  it("is sent to the sign-in page", async () => {
    await expect(requireAuth()).rejects.toThrow("redirect:/login");
  });
});

it("keeps access until the expiry time", async () => {
  mockPrisma.user.findUnique.mockResolvedValue(row(FUTURE) as never);
  await expect(getAuthUser()).resolves.toMatchObject({ id: "user-1" });
});
