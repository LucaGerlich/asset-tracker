import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi.fn(),
}));

// redirect() throws in Next.js; mirror that so control flow stops like it does.
vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

import { getOrganizationContext } from "@/lib/organization-context";
import { pageFeatureState, requirePageAccess } from "@/lib/page-guards";
import { afterEach } from "vitest";
import { stubCloudMode } from "../../../tests/setup/cloud-mode";

const mockGetContext = vi.mocked(getOrganizationContext);

type Context = NonNullable<Awaited<ReturnType<typeof getOrganizationContext>>>;

function makeContext(overrides: {
  userId?: string;
  isAdmin?: boolean;
  permissions?: string[];
}): Context {
  return {
    userId: overrides.userId ?? "user-self",
    isAdmin: overrides.isAdmin ?? false,
    permissions: new Set(overrides.permissions ?? []),
  } as unknown as Context;
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("requirePageAccess", () => {
  it("redirects to /login without a context", async () => {
    mockGetContext.mockResolvedValue(null);
    await expect(
      requirePageAccess({ permission: "user:view" }),
    ).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("redirects a standard user without the permission to /dashboard", async () => {
    mockGetContext.mockResolvedValue(makeContext({}));
    await expect(
      requirePageAccess({ permission: "user:view" }),
    ).rejects.toThrow("NEXT_REDIRECT:/dashboard");
  });

  it("resolves for a user holding the permission", async () => {
    const ctx = makeContext({ permissions: ["user:view"] });
    mockGetContext.mockResolvedValue(ctx);
    await expect(requirePageAccess({ permission: "user:view" })).resolves.toBe(
      ctx,
    );
  });

  it("resolves for an admin without the permission", async () => {
    const ctx = makeContext({ isAdmin: true });
    mockGetContext.mockResolvedValue(ctx);
    await expect(requirePageAccess({ permission: "user:view" })).resolves.toBe(
      ctx,
    );
  });

  it("resolves when selfId equals the own user id", async () => {
    const ctx = makeContext({ userId: "user-self" });
    mockGetContext.mockResolvedValue(ctx);
    await expect(
      requirePageAccess({ permission: "user:view", selfId: "user-self" }),
    ).resolves.toBe(ctx);
  });

  it("redirects when selfId is another user's id and not admin", async () => {
    mockGetContext.mockResolvedValue(makeContext({ userId: "user-self" }));
    await expect(requirePageAccess({ selfId: "user-other" })).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard",
    );
  });

  it("is admin-only with no options", async () => {
    mockGetContext.mockResolvedValue(makeContext({}));
    await expect(requirePageAccess({})).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard",
    );
  });
});

describe("requirePageAccess with an API key context", () => {
  // getOrganizationContext reports a key as a non-admin holding only its scopes.
  const keyContext = () =>
    makeContext({ isAdmin: false, permissions: ["asset:view"] });

  it("redirects an admin-only page", async () => {
    mockGetContext.mockResolvedValue(keyContext());
    await expect(requirePageAccess({})).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard",
    );
  });

  it("redirects a page needing a permission outside the scopes", async () => {
    mockGetContext.mockResolvedValue(keyContext());
    await expect(
      requirePageAccess({ permission: "user:view" }),
    ).rejects.toThrow("NEXT_REDIRECT:/dashboard");
  });
});

describe("pageFeatureState", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const ctxWith = (features: string[], isAdmin = true) =>
    ({
      isAdmin,
      entitlements: { features, maxAssets: null, maxUsers: null },
    }) as unknown as Context;

  it("is available when the organization has the feature", () => {
    expect(
      pageFeatureState(ctxWith(["tco_dashboard"]), "tco_dashboard").available,
    ).toBe(true);
  });

  it("is unavailable when the feature is missing", () => {
    expect(
      pageFeatureState(ctxWith(["procurement"]), "tco_dashboard").available,
    ).toBe(false);
  });

  it("offers the billing link only to admins of a deployment with billing", () => {
    stubCloudMode();
    vi.stubEnv("BILLING_URL", "https://billing.example.com");

    expect(pageFeatureState(ctxWith([]), "procurement").billingEnabled).toBe(
      true,
    );
    expect(
      pageFeatureState(ctxWith([], false), "procurement").billingEnabled,
    ).toBe(false);
  });

  it("offers no billing link without billing", () => {
    expect(pageFeatureState(ctxWith([]), "procurement").billingEnabled).toBe(
      false,
    );
  });
});
