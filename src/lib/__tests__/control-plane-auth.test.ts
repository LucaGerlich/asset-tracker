// src/lib/__tests__/control-plane-auth.test.ts
import { describe, it, expect, vi, afterEach } from "vitest";
import {
  TEST_CONTROL_PLANE_SECRET,
  stubCloudMode,
} from "../../../tests/setup/cloud-mode";
import { bearerMatches, requireControlPlane } from "@/lib/control-plane/auth";

const PREVIOUS_SECRET = "previous-control-plane-secret-abcdefghijklmnop";
const CRON_SECRET = "cron-secret-that-is-long-enough-0123456789";

function request(authorization?: string, cookie?: string): Request {
  return new Request("http://localhost:3000/api/internal/orgs", {
    headers: {
      ...(authorization ? { authorization } : {}),
      ...(cookie ? { cookie } : {}),
    },
  });
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("bearerMatches", () => {
  const secret = "s3cret-value-for-the-bearer-comparison";

  it("accepts exactly `Bearer <secret>`", () => {
    expect(bearerMatches(`Bearer ${secret}`, secret)).toBe(true);
  });

  it.each([
    ["a missing header", null],
    ["an empty header", ""],
    ["the bare secret", secret],
    ["another scheme", `Basic ${secret}`],
    ["a lowercase scheme", `bearer ${secret}`],
    ["a trailing space", `Bearer ${secret} `],
    ["a longer token", `Bearer ${secret}x`],
    ["a shorter token", "Bearer s3cret"],
    [
      "a different token of the same length",
      `Bearer ${"x".repeat(secret.length)}`,
    ],
  ])("rejects %s", (_name, header) => {
    expect(bearerMatches(header, secret)).toBe(false);
  });

  it("never matches an unset or empty secret", () => {
    expect(bearerMatches("Bearer undefined", undefined)).toBe(false);
    expect(bearerMatches("Bearer ", "")).toBe(false);
    expect(bearerMatches("Bearer ", undefined)).toBe(false);
  });

  it("does not fall back to CRON_SECRET for an unset secret", () => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
    expect(bearerMatches(`Bearer ${CRON_SECRET}`, undefined)).toBe(false);
  });
});

describe("requireControlPlane", () => {
  it("answers 404 outside cloud mode, whatever the request carries", async () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", "");

    const denied = requireControlPlane(
      request(`Bearer ${TEST_CONTROL_PLANE_SECRET}`),
    );

    expect(denied?.status).toBe(404);
    expect(await denied?.json()).toEqual({
      error: "Not found",
      code: "not_found",
    });
  });

  it("answers 401 without an Authorization header", async () => {
    stubCloudMode();

    const denied = requireControlPlane(request());

    expect(denied?.status).toBe(401);
    expect(await denied?.json()).toEqual({
      error: "Unauthorized",
      code: "unauthorized",
    });
  });

  it("answers 401 for a wrong bearer token", () => {
    stubCloudMode();
    expect(requireControlPlane(request("Bearer wrong"))?.status).toBe(401);
  });

  it("lets the current secret through", () => {
    stubCloudMode();
    expect(
      requireControlPlane(request(`Bearer ${TEST_CONTROL_PLANE_SECRET}`)),
    ).toBeNull();
  });

  it("accepts the previous secret while it is set", () => {
    stubCloudMode();
    vi.stubEnv("CONTROL_PLANE_SECRET_PREVIOUS", PREVIOUS_SECRET);

    expect(
      requireControlPlane(request(`Bearer ${PREVIOUS_SECRET}`)),
    ).toBeNull();
    expect(
      requireControlPlane(request(`Bearer ${TEST_CONTROL_PLANE_SECRET}`)),
    ).toBeNull();
  });

  it("rejects the previous secret once it is unset", () => {
    stubCloudMode();
    vi.stubEnv("CONTROL_PLANE_SECRET_PREVIOUS", "");

    expect(
      requireControlPlane(request(`Bearer ${PREVIOUS_SECRET}`))?.status,
    ).toBe(401);
  });

  it("does not let an empty bearer token match an unset previous secret", () => {
    stubCloudMode();
    vi.stubEnv("CONTROL_PLANE_SECRET_PREVIOUS", "");

    expect(requireControlPlane(request("Bearer "))?.status).toBe(401);
    expect(requireControlPlane(request("Bearer undefined"))?.status).toBe(401);
  });

  it("never accepts CRON_SECRET, even when the previous secret is unset", () => {
    stubCloudMode();
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
    vi.stubEnv("CONTROL_PLANE_SECRET_PREVIOUS", "");

    expect(requireControlPlane(request(`Bearer ${CRON_SECRET}`))?.status).toBe(
      401,
    );
  });

  it("never accepts a session cookie", () => {
    stubCloudMode();

    expect(
      requireControlPlane(
        request(undefined, "better-auth.session_token=abc.def"),
      )?.status,
    ).toBe(401);
  });
});
