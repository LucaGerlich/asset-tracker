import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/org-lock-redirect", () => ({
  shouldCheckOrgLock: vi.fn(() => false),
  getLockedRedirect: vi.fn(async () => null),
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

describe("proxy Content-Security-Policy analytics source", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("names no analytics host when analytics is not configured", async () => {
    const res = await proxy(new NextRequest("http://localhost/login"));
    const csp = res.headers.get("Content-Security-Policy") ?? "";

    expect(csp).toContain("connect-src");
    expect(csp).not.toContain("analytics");
  });

  it("allows the configured analytics origin in connect-src", async () => {
    vi.stubEnv("ANALYTICS_SCRIPT_URL", "https://analytics.example/script.js");
    vi.stubEnv("ANALYTICS_WEBSITE_ID", "abc");
    vi.resetModules();
    const { proxy: configuredProxy } = await import("@/proxy");

    const res = await configuredProxy(
      new NextRequest("http://localhost/login"),
    );
    const csp = res.headers.get("Content-Security-Policy") ?? "";
    const connectSrc = csp
      .split("; ")
      .find((directive) => directive.startsWith("connect-src"));

    expect(connectSrc).toContain("https://analytics.example");
  });
});
