import { describe, it, expect, vi } from "vitest";
import { existsSync } from "node:fs";
import path from "node:path";

const getSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession } } }));
vi.mock("next/headers", () => ({ headers: async () => new Headers() }));
vi.mock("next/navigation", () => ({
  redirect: vi.fn((to: string) => {
    throw new Error(`NEXT_REDIRECT:${to}`);
  }),
}));

import Home from "@/app/page";
import robots from "@/app/robots";

const APP_DIR = path.resolve(__dirname, "..");

describe("root page", () => {
  it("sends a signed-in user to the dashboard", async () => {
    getSession.mockResolvedValue({ user: { id: "u1" } });
    await expect(Home()).rejects.toThrow("NEXT_REDIRECT:/dashboard");
  });

  it("sends a visitor without a session to the login page", async () => {
    getSession.mockResolvedValue(null);
    await expect(Home()).rejects.toThrow("NEXT_REDIRECT:/login");
  });

  it("treats a failing session lookup as signed out", async () => {
    getSession.mockRejectedValue(new Error("stale token"));
    await expect(Home()).rejects.toThrow("NEXT_REDIRECT:/login");
  });
});

describe("robots", () => {
  it("disallows everything and names no sitemap", () => {
    const result = robots();
    expect(result.rules).toEqual([{ userAgent: "*", disallow: "/" }]);
    expect(result.sitemap).toBeUndefined();
  });
});

describe("marketing site is not part of the app", () => {
  it.each(["(marketing)", "pricing", "sitemap.ts", "opengraph-image.tsx"])(
    "has no %s in the app directory",
    (entry) => {
      expect(existsSync(path.join(APP_DIR, entry))).toBe(false);
    },
  );
});

describe("feature-flags", () => {
  it("exports only the live API without a selfHosted flag", async () => {
    const flags = await import("@/lib/feature-flags");
    expect(Object.keys(flags).sort()).toEqual([
      "getFeatureFlags",
      "isFeatureEnabled",
    ]);
    expect(flags.getFeatureFlags()).not.toHaveProperty("selfHosted");
  });
});
