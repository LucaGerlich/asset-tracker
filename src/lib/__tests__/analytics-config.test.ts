import { describe, expect, it } from "vitest";
import { getAnalyticsConfig } from "@/lib/analytics-config";

describe("getAnalyticsConfig", () => {
  it("returns null when nothing is configured", () => {
    expect(getAnalyticsConfig({})).toBeNull();
  });

  it("returns null when only the script URL is set", () => {
    expect(
      getAnalyticsConfig({
        ANALYTICS_SCRIPT_URL: "https://analytics.example/script.js",
      }),
    ).toBeNull();
  });

  it("returns null when only the website id is set", () => {
    expect(getAnalyticsConfig({ ANALYTICS_WEBSITE_ID: "abc" })).toBeNull();
  });

  it("returns null for a non-https script URL", () => {
    expect(
      getAnalyticsConfig({
        ANALYTICS_SCRIPT_URL: "http://analytics.example/script.js",
        ANALYTICS_WEBSITE_ID: "abc",
      }),
    ).toBeNull();
  });

  it("returns null for an unparseable script URL", () => {
    expect(
      getAnalyticsConfig({
        ANALYTICS_SCRIPT_URL: "not a url",
        ANALYTICS_WEBSITE_ID: "abc",
      }),
    ).toBeNull();
  });

  it("returns the config with the origin when both are valid", () => {
    expect(
      getAnalyticsConfig({
        ANALYTICS_SCRIPT_URL: "https://analytics.example/script.js",
        ANALYTICS_WEBSITE_ID: "abc",
      }),
    ).toEqual({
      scriptUrl: "https://analytics.example/script.js",
      websiteId: "abc",
      origin: "https://analytics.example",
    });
  });
});
