import { describe, it, expect, vi, afterEach } from "vitest";
import { getAppOrigin } from "@/lib/app-origin";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("getAppOrigin", () => {
  it("drops a trailing slash", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://app.example.com/");
    expect(getAppOrigin()).toBe("https://app.example.com");
  });

  it("drops a path and keeps a non-default port", () => {
    vi.stubEnv("BETTER_AUTH_URL", "https://app.example.com:8443/base/path");
    expect(getAppOrigin()).toBe("https://app.example.com:8443");
  });

  it("falls back to NEXT_PUBLIC_APP_URL like getBaseUrl", () => {
    vi.stubEnv("BETTER_AUTH_URL", "");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://fallback.example.com/x");
    expect(getAppOrigin()).toBe("https://fallback.example.com");
  });
});
