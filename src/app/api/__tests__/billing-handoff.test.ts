import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import { jwtVerify, errors } from "jose";
import {
  TEST_CONTROL_PLANE_SECRET,
  stubCloudMode,
} from "../../../../tests/setup/cloud-mode";

// The real api-auth guards run here (session + org status): the point is that a
// locked or read-only org's admin still gets a token, and that an API key never does.
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/api-keys", () => ({ validateApiKey: vi.fn() }));

import { POST } from "@/app/api/billing/handoff/route";
import { auth } from "@/lib/auth";
import { headers } from "next/headers";
import prisma from "@/lib/prisma";
import { validateApiKey } from "@/lib/api-keys";
import { requireApiAuth } from "@/lib/api-auth";
import { deriveKey } from "@/lib/control-plane/keys";

const mockAuth = vi.mocked(auth, true);
const mockPrisma = vi.mocked(prisma, true);
const mockHeaders = vi.mocked(headers);
const mockValidateApiKey = vi.mocked(validateApiKey);

const APP_ORIGIN = "https://app.example.com";
const BILLING_ORIGIN = "https://billing.example.com";
const DAY_MS = 24 * 60 * 60 * 1000;

interface OrgRow {
  isActive: boolean;
  suspendedAt: Date | null;
  lockedAt: Date | null;
  entitlements: unknown;
}

function dbUser(
  overrides: {
    isadmin?: boolean;
    email?: string | null;
    organizationId?: string | null;
    organization?: Partial<OrgRow> | null;
  } = {},
) {
  const { organization, ...rest } = overrides;
  return {
    userid: "user-1",
    username: "jdoe",
    firstname: "Jane",
    lastname: "Doe",
    email: "jane@example.com",
    isadmin: true,
    canrequest: true,
    organizationId: "org-1",
    departmentId: null,
    isActive: true,
    organization:
      organization === null
        ? null
        : {
            isActive: true,
            suspendedAt: null,
            lockedAt: null,
            entitlements: null,
            ...organization,
          },
    ...rest,
  };
}

function handoffRequest(
  options: { origin?: string | null; nonce?: string } = {},
): NextRequest {
  const { origin = APP_ORIGIN, nonce } = options;
  const requestHeaders: Record<string, string> = {};
  if (origin !== null) requestHeaders.origin = origin;
  if (nonce) requestHeaders["x-nonce"] = nonce;
  return new NextRequest(`${APP_ORIGIN}/api/billing/handoff`, {
    method: "POST",
    headers: requestHeaders,
  });
}

/** The token field of the returned page. */
function tokenOf(html: string): string {
  const match = html.match(/name="token" value="([^"]+)"/);
  if (!match) throw new Error("no token field in the page");
  return match[1];
}

beforeEach(() => {
  vi.clearAllMocks();
  stubCloudMode();
  vi.stubEnv("BETTER_AUTH_URL", APP_ORIGIN);
  vi.stubEnv("BILLING_URL", BILLING_ORIGIN);
  mockHeaders.mockResolvedValue(new Headers());
  mockAuth.api.getSession.mockResolvedValue({
    user: { id: "user-1", isadmin: true },
  } as never);
  mockPrisma.user.findUnique.mockResolvedValue(dbUser() as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/billing/handoff availability", () => {
  it("answers 404 without BILLING_URL, before any auth work", async () => {
    vi.stubEnv("BILLING_URL", "");

    const response = await POST(handoffRequest());

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({
      error: "Not found",
      code: "not_found",
    });
    expect(mockAuth.api.getSession).not.toHaveBeenCalled();
  });

  it("answers 404 outside cloud mode even when BILLING_URL is set (stale SaaS data)", async () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", "");

    const response = await POST(handoffRequest());

    expect(response.status).toBe(404);
    expect(mockAuth.api.getSession).not.toHaveBeenCalled();
  });

  it("answers 404 when BILLING_URL is not a bare https origin", async () => {
    vi.stubEnv("BILLING_URL", `${BILLING_ORIGIN}/some/path`);

    const response = await POST(handoffRequest());

    expect(response.status).toBe(404);
  });
});

describe("POST /api/billing/handoff authorization", () => {
  it("rejects a request without a session with 401", async () => {
    mockAuth.api.getSession.mockResolvedValue(null as never);

    const response = await POST(handoffRequest());

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "unauthorized" });
  });

  it("rejects an API key with 403 api_key_scope", async () => {
    mockHeaders.mockResolvedValue(
      new Headers({ authorization: "Bearer at_test_key" }),
    );
    // The key's organization holds api_keys, so the key authenticates (Task 7's
    // use-time gate passes) and the route itself refuses it.
    mockValidateApiKey.mockResolvedValue({
      id: "key-1",
      scopes: ["settings:edit"],
      user: dbUser({
        organization: {
          entitlements: {
            features: ["api_keys"],
            maxAssets: null,
            maxUsers: null,
          },
        },
      }),
    } as never);

    const response = await POST(handoffRequest());

    expect(response.status).toBe(403);
    const body = await response.json();
    expect(body).toMatchObject({ code: "api_key_scope" });
    expect(JSON.stringify(body)).not.toContain("eyJ");
    expect(mockAuth.api.getSession).not.toHaveBeenCalled();
  });

  it("rejects an API key of an organization without api_keys and issues no token", async () => {
    mockHeaders.mockResolvedValue(
      new Headers({ authorization: "Bearer at_test_key" }),
    );
    mockValidateApiKey.mockResolvedValue({
      id: "key-1",
      scopes: ["settings:edit"],
      user: dbUser(),
    } as never);

    const response = await POST(handoffRequest());

    expect(response.status).toBe(403);
    expect(JSON.stringify(await response.json())).not.toContain("eyJ");
  });

  it("rejects a non-admin with 403 not_admin", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(
      dbUser({ isadmin: false }) as never,
    );

    const response = await POST(handoffRequest());

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "not_admin" });
  });

  it("rejects a demoted admin whose session still says admin", async () => {
    mockAuth.api.getSession.mockResolvedValue({
      user: { id: "user-1", isadmin: true },
    } as never);
    mockPrisma.user.findUnique.mockResolvedValue(
      dbUser({ isadmin: false }) as never,
    );

    const response = await POST(handoffRequest());

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "not_admin" });
  });

  it("rejects a deactivated admin with 401", async () => {
    mockPrisma.user.findUnique.mockResolvedValue({
      ...dbUser(),
      isActive: false,
    } as never);

    const response = await POST(handoffRequest());

    expect(response.status).toBe(401);
  });

  it.each([
    ["a foreign origin", "https://evil.example.com"],
    ["another scheme", "http://app.example.com"],
    ["another port", "https://app.example.com:8443"],
    ["the literal null origin", "null"],
    ["the billing origin", BILLING_ORIGIN],
  ])("rejects %s with 403 bad_origin", async (_label, origin) => {
    const response = await POST(handoffRequest({ origin }));

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "bad_origin" });
  });

  it("rejects a request without an Origin header with 403 bad_origin", async () => {
    const response = await POST(handoffRequest({ origin: null }));

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "bad_origin" });
  });

  it("compares the Origin with the app origin even when BETTER_AUTH_URL has a path", async () => {
    vi.stubEnv("BETTER_AUTH_URL", `${APP_ORIGIN}/`);

    const response = await POST(handoffRequest({ origin: APP_ORIGIN }));

    expect(response.status).toBe(200);
  });

  it("rejects an admin without an organization with 403 organization_required", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(
      dbUser({ organizationId: null, organization: null }) as never,
    );

    const response = await POST(handoffRequest());

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      code: "organization_required",
    });
  });

  it("rejects an admin without an email address with 403 not_admin", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(
      dbUser({ email: null }) as never,
    );

    const response = await POST(handoffRequest());

    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "not_admin" });
  });
});

describe("POST /api/billing/handoff response", () => {
  it("answers an admin with the form page and no-store and strict-origin headers", async () => {
    const response = await POST(handoffRequest({ nonce: "bm9uY2U=" }));
    const html = await response.text();

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(
      "text/html; charset=utf-8",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("referrer-policy")).toBe("strict-origin");
    expect(html).toContain(`action="${BILLING_ORIGIN}/handoff"`);
    expect(html).toContain('method="post"');
    expect(html).toContain('<script nonce="bm9uY2U=">');
  });

  it("renders no script when the proxy supplied no nonce", async () => {
    const response = await POST(handoffRequest());

    expect(await response.text()).not.toContain("<script");
  });

  it("signs the admin's id, organization and email into the token", async () => {
    const response = await POST(handoffRequest());
    const token = tokenOf(await response.text());

    const { payload } = await jwtVerify(
      token,
      deriveKey("handoff-v1", TEST_CONTROL_PLANE_SECRET),
      { issuer: APP_ORIGIN, audience: "billing-handoff" },
    );
    expect(payload).toMatchObject({
      sub: "user-1",
      orgId: "org-1",
      email: "jane@example.com",
    });
    expect(payload.exp).toBe((payload.iat ?? 0) + 60);
  });

  it("issues a token that is dead after 60 seconds", async () => {
    const response = await POST(handoffRequest());
    const token = tokenOf(await response.text());

    await expect(
      jwtVerify(token, deriveKey("handoff-v1", TEST_CONTROL_PLANE_SECRET), {
        currentDate: new Date(Date.now() + 61_000),
      }),
    ).rejects.toBeInstanceOf(errors.JWTExpired);
  });

  it("gives a locked-out organization's admin a token (the status block is skipped)", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(
      dbUser({ organization: { lockedAt: new Date() } }) as never,
    );
    // The same fixture is refused by the regular guard, so the 200 below is the skip.
    await expect(requireApiAuth()).rejects.toMatchObject({
      code: "org_locked",
    });

    const response = await POST(handoffRequest());

    expect(response.status).toBe(200);
    expect(tokenOf(await response.text())).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
  });

  it("gives a past-grace suspended organization's admin a token", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(
      dbUser({
        organization: { suspendedAt: new Date(Date.now() - 30 * DAY_MS) },
      }) as never,
    );

    const response = await POST(handoffRequest());

    expect(response.status).toBe(200);
  });

  it("gives a read-only organization's admin a token", async () => {
    mockPrisma.user.findUnique.mockResolvedValue(
      dbUser({ organization: { suspendedAt: new Date() } }) as never,
    );

    const response = await POST(handoffRequest());

    expect(response.status).toBe(200);
  });

  it("never puts the token in a redirect, a header or the form action", async () => {
    const response = await POST(handoffRequest());
    const html = await response.text();
    const token = tokenOf(html);

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
    for (const [, value] of response.headers) {
      expect(value).not.toContain(token);
    }
    const action = html.match(/<form [^>]*action="([^"]+)"/)?.[1] ?? "";
    expect(action).toBe(`${BILLING_ORIGIN}/handoff`);
    expect(action).not.toContain("?");
    expect(action).not.toContain(token);
  });

  it("answers 500 with a generic body when something unexpected fails", async () => {
    mockPrisma.user.findUnique.mockRejectedValue(
      new Error("connection to db.internal:5432 refused"),
    );

    const response = await POST(handoffRequest());
    const text = await response.text();

    expect(response.status).toBe(500);
    expect(JSON.parse(text)).toEqual({
      error: "Failed to start the billing handoff",
      code: "internal_error",
    });
    expect(text).not.toContain("db.internal");
  });
});
