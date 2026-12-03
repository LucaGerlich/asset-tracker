import { describe, expect, it, vi } from "vitest";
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
