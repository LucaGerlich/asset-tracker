import { describe, expect, it } from "vitest";
import { getLegalLinks, validateMarketingUrl } from "@/lib/legal-links";

describe("getLegalLinks", () => {
  it("returns no links when the marketing site is not configured", () => {
    expect(getLegalLinks({})).toBeNull();
    expect(getLegalLinks({ NEXT_PUBLIC_MARKETING_URL: "" })).toBeNull();
  });

  it("builds the terms and privacy links on the marketing origin", () => {
    expect(
      getLegalLinks({ NEXT_PUBLIC_MARKETING_URL: "https://example.com/" }),
    ).toEqual({
      terms: "https://example.com/terms",
      privacy: "https://example.com/privacy",
    });
  });

  it("returns no links for a malformed or non-http value", () => {
    expect(
      getLegalLinks({ NEXT_PUBLIC_MARKETING_URL: "not a url" }),
    ).toBeNull();
    expect(
      getLegalLinks({ NEXT_PUBLIC_MARKETING_URL: "javascript:alert(1)" }),
    ).toBeNull();
  });
});

describe("validateMarketingUrl", () => {
  it("accepts an unset value and a bare https origin", () => {
    expect(validateMarketingUrl({})).toBeNull();
    expect(
      validateMarketingUrl({
        NEXT_PUBLIC_MARKETING_URL: "https://example.com",
      }),
    ).toBeNull();
  });

  it.each([
    "not a url",
    "https://example.com/site",
    "https://example.com/?a=1",
  ])("rejects %s", (value) => {
    expect(
      validateMarketingUrl({ NEXT_PUBLIC_MARKETING_URL: value }),
    ).toContain("NEXT_PUBLIC_MARKETING_URL");
  });

  it("requires https in production but not in development", () => {
    const env = { NEXT_PUBLIC_MARKETING_URL: "http://www.localhost:3000" };
    expect(
      validateMarketingUrl({ ...env, NODE_ENV: "development" }),
    ).toBeNull();
    expect(validateMarketingUrl({ ...env, NODE_ENV: "production" })).toContain(
      "https",
    );
  });

  it("never echoes the configured value", () => {
    const message = validateMarketingUrl({
      NEXT_PUBLIC_MARKETING_URL: "https://secret.example.com/path",
    });
    expect(message).not.toContain("secret.example.com");
  });
});
