import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/org-lock-redirect", () => ({
  shouldCheckOrgLock: vi.fn(() => false),
  getLockedRedirect: vi.fn(async () => null),
}));

const checkRateLimitMock = vi.hoisted(() => vi.fn());
vi.mock("@/lib/rate-limit", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rate-limit")>()),
  checkRateLimit: checkRateLimitMock,
}));

import { proxy } from "@/proxy";

describe("proxy public routes", () => {
  it.each(["/mfa-verify", "/set-password/3f0e1c9a-token"])(
    "serves %s without a session",
    async (pathname) => {
      const res = await proxy(new NextRequest(`http://localhost${pathname}`));

      expect(res.status).toBe(200);
      expect(res.headers.get("location")).toBeNull();
    },
  );

  it.each(["/mfa-verifyx", "/set-passwordx", "/dashboard"])(
    "still sends anonymous %s to the login page",
    async (pathname) => {
      const res = await proxy(new NextRequest(`http://localhost${pathname}`));

      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toContain("/login");
    },
  );
});

describe("proxy Content-Security-Policy", () => {
  it("names no analytics host", async () => {
    const res = await proxy(new NextRequest("http://localhost/login"));
    const csp = res.headers.get("Content-Security-Policy") ?? "";

    expect(csp).toContain("connect-src");
    expect(csp).not.toContain("analytics");
  });
});

describe("proxy marketing paths", () => {
  it.each(["/pricing", "/terms", "/privacy", "/sitemap.xml"])(
    "sends anonymous %s to the login page",
    async (pathname) => {
      const res = await proxy(new NextRequest(`http://localhost${pathname}`));

      expect(res.status).toBe(307);
      expect(res.headers.get("location")).toContain("/login");
    },
  );

  it("serves the root page without a session so it can redirect itself", async () => {
    const res = await proxy(new NextRequest("http://localhost/"));

    expect(res.status).toBe(200);
  });
});

describe("proxy client address", () => {
  const forwardedClientIp = (res: Response) =>
    res.headers.get("x-middleware-request-x-client-ip");

  afterEach(() => {
    vi.unstubAllEnvs();
    checkRateLimitMock.mockReset();
  });

  it("forwards the address from the trusted proxy hop as x-client-ip", async () => {
    const res = await proxy(
      new NextRequest("http://localhost/login", {
        headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.5" },
      }),
    );

    expect(forwardedClientIp(res)).toBe("203.0.113.5");
  });

  it("overwrites an x-client-ip sent by the client", async () => {
    const res = await proxy(
      new NextRequest("http://localhost/login", {
        headers: {
          "x-client-ip": "9.9.9.9",
          "x-forwarded-for": "203.0.113.5",
        },
      }),
    );

    expect(forwardedClientIp(res)).toBe("203.0.113.5");
  });

  it("removes a spoofed x-client-ip when no address can be resolved", async () => {
    const res = await proxy(
      new NextRequest("http://localhost/login", {
        headers: { "x-client-ip": "9.9.9.9" },
      }),
    );

    expect(forwardedClientIp(res)).toBe("unknown");
  });

  it("keys the rate limit on the resolved address, not the first entry", async () => {
    checkRateLimitMock.mockResolvedValue({
      success: true,
      remaining: 99,
      resetTime: Date.now() + 1000,
      total: 100,
    });

    const res = await proxy(
      new NextRequest("http://localhost/api/assets", {
        headers: { "x-forwarded-for": "6.6.6.6, 203.0.113.5" },
      }),
    );

    expect(checkRateLimitMock).toHaveBeenCalledWith(
      "203.0.113.5:/api/assets",
      expect.anything(),
    );
    expect(forwardedClientIp(res)).toBe("203.0.113.5");
  });
});

describe("proxy authorization header", () => {
  const forwardedHeaders = (res: Response) =>
    (res.headers.get("x-middleware-override-headers") ?? "").split(",");

  const withKey = (pathname: string) =>
    proxy(
      new NextRequest(`http://localhost${pathname}`, {
        headers: {
          authorization: "Bearer at_example",
          cookie: "better-auth.session_token=dummy",
        },
      }),
    );

  it("is not forwarded to page requests", async () => {
    const res = await withKey("/dashboard");

    expect(res.status).toBe(200);
    expect(forwardedHeaders(res)).not.toContain("authorization");
  });

  it("is kept for API requests", async () => {
    checkRateLimitMock.mockResolvedValue({
      success: true,
      remaining: 99,
      resetTime: Date.now() + 1000,
      total: 100,
    });

    const res = await withKey("/api/asset");

    expect(forwardedHeaders(res)).toContain("authorization");
  });
});
