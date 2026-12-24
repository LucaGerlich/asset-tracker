import { describe, it, expect, vi, afterEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/org-lock-redirect", () => ({
  shouldCheckOrgLock: vi.fn(() => false),
  getLockedRedirect: vi.fn(async () => null),
}));

import { buildCspHeader, getBillingOrigin } from "@/lib/csp";
import { proxy } from "@/proxy";

const NONCE = "bm9uY2U=";
const STRIPE = "https://billing.stripe.com";

/** The value of one directive, for example directive(header, "form-action"). */
function directive(header: string, name: string): string | undefined {
  return header
    .split("; ")
    .find((part) => part === name || part.startsWith(`${name} `));
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("getBillingOrigin", () => {
  it("is null when BILLING_URL is unset or empty", () => {
    expect(getBillingOrigin({})).toBeNull();
    expect(getBillingOrigin({ BILLING_URL: "" })).toBeNull();
  });

  it("returns the origin of a valid https URL", () => {
    expect(
      getBillingOrigin({ BILLING_URL: "https://billing.example.com" }),
    ).toBe("https://billing.example.com");
    expect(
      getBillingOrigin({ BILLING_URL: "https://billing.example.com/" }),
    ).toBe("https://billing.example.com");
  });

  it.each([
    ["not a URL", "billing"],
    ["plain http in production", "http://billing.example.com"],
    ["credentials", "https://user:secret@billing.example.com"],
    ["a query", "https://billing.example.com/?a=1"],
    ["a fragment", "https://billing.example.com/#x"],
    ["a path", "https://billing.example.com/app"],
    ["a script URL", "javascript:alert(1)"],
  ])("is null for %s and never throws", (_label, value) => {
    expect(
      getBillingOrigin({ NODE_ENV: "production", BILLING_URL: value }),
    ).toBeNull();
  });

  it("allows http on localhost outside production only", () => {
    expect(
      getBillingOrigin({
        NODE_ENV: "development",
        BILLING_URL: "http://localhost:4000",
      }),
    ).toBe("http://localhost:4000");
    expect(
      getBillingOrigin({
        NODE_ENV: "production",
        BILLING_URL: "http://localhost:4000",
      }),
    ).toBeNull();
  });
});

describe("buildCspHeader", () => {
  it("keeps today's directives", () => {
    const header = buildCspHeader(NONCE, { NODE_ENV: "production" });

    expect(directive(header, "default-src")).toBe("default-src 'self'");
    expect(directive(header, "script-src")).toBe(
      `script-src 'nonce-${NONCE}' 'strict-dynamic' 'unsafe-inline' 'unsafe-eval'`,
    );
    expect(directive(header, "style-src")).toBe(
      "style-src 'self' 'unsafe-inline'",
    );
    expect(directive(header, "img-src")).toBe(
      "img-src 'self' data: blob: https:",
    );
    expect(directive(header, "font-src")).toBe("font-src 'self' data:");
    expect(directive(header, "worker-src")).toBe("worker-src 'self' blob:");
    expect(directive(header, "frame-src")).toBe(
      "frame-src 'self' https://*.stripe.com https://challenges.cloudflare.com",
    );
    expect(directive(header, "object-src")).toBe("object-src 'none'");
    expect(directive(header, "base-uri")).toBe("base-uri 'self'");
    expect(directive(header, "frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(directive(header, "connect-src")).toContain("https://*.stripe.com");
  });

  it("keeps the Stripe origin in form-action when BILLING_URL is unset", () => {
    const header = buildCspHeader(NONCE, { NODE_ENV: "production" });
    expect(directive(header, "form-action")).toBe(
      `form-action 'self' ${STRIPE}`,
    );
  });

  it("appends the billing origin to form-action when BILLING_URL is set", () => {
    const header = buildCspHeader(NONCE, {
      NODE_ENV: "production",
      BILLING_URL: "https://billing.example.com/",
    });
    expect(directive(header, "form-action")).toBe(
      `form-action 'self' ${STRIPE} https://billing.example.com`,
    );
  });

  it("ignores an invalid BILLING_URL", () => {
    const header = buildCspHeader(NONCE, {
      NODE_ENV: "production",
      BILLING_URL: "https://user:secret@billing.example.com",
    });
    expect(directive(header, "form-action")).toBe(
      `form-action 'self' ${STRIPE}`,
    );
    expect(header).not.toContain("secret");
  });

  it.each(["production", "development"])(
    "lets the browser reach DYMO Connect on this computer (%s)",
    (NODE_ENV) => {
      const sources = directive(
        buildCspHeader(NONCE, { NODE_ENV }),
        "connect-src",
      );
      // The ports the DYMO SDK tries, on both names it uses.
      for (const host of ["127.0.0.1", "localhost"]) {
        for (let port = 41951; port <= 41960; port++) {
          expect(sources).toContain(` https://${host}:${port}`);
        }
      }
      expect(sources).not.toContain(":41961");
      expect(sources).not.toContain("http://");
    },
  );
});

describe("proxy CSP header", () => {
  async function cspFor(path: string): Promise<string> {
    const res = await proxy(new NextRequest(`http://localhost${path}`));
    return res.headers.get("content-security-policy") ?? "";
  }

  it("lets forms post to the billing origin when BILLING_URL is set", async () => {
    vi.stubEnv("BILLING_URL", "https://billing.example.com");

    const header = await cspFor("/login");

    expect(directive(header, "form-action")).toBe(
      `form-action 'self' ${STRIPE} https://billing.example.com`,
    );
  });

  it("leaves form-action alone when BILLING_URL is unset", async () => {
    vi.stubEnv("BILLING_URL", "");

    const header = await cspFor("/login");

    expect(directive(header, "form-action")).toBe(
      `form-action 'self' ${STRIPE}`,
    );
  });

  it("reads BILLING_URL on every request instead of caching it at import", async () => {
    vi.stubEnv("BILLING_URL", "");
    expect(directive(await cspFor("/login"), "form-action")).toBe(
      `form-action 'self' ${STRIPE}`,
    );

    vi.stubEnv("BILLING_URL", "https://billing.example.com");
    expect(directive(await cspFor("/login"), "form-action")).toContain(
      "https://billing.example.com",
    );
  });
});
