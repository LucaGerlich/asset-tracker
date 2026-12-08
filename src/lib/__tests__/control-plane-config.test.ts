import { describe, it, expect } from "vitest";
import {
  MIN_SECRET_LENGTH,
  parseNewOrgEntitlements,
  parseSuperAdminEmails,
  validateControlPlaneConfig,
  validateServiceUrl,
} from "@/lib/control-plane/config";

const SECRET = "c".repeat(48);
const PREVIOUS = "p".repeat(48);
const ENTITLEMENTS = JSON.stringify({
  features: ["api_keys"],
  maxAssets: 100,
  maxUsers: 3,
});

/** A complete, valid cloud configuration. */
const ok = {
  CONTROL_PLANE_SECRET: SECRET,
  NEW_ORG_ENTITLEMENTS: ENTITLEMENTS,
  SUPER_ADMIN_EMAILS: "operator@example.com",
  NODE_ENV: "production",
};

describe("validateServiceUrl", () => {
  const production = { NODE_ENV: "production" };
  const development = { NODE_ENV: "development" };

  it("treats an unset or empty value as fine", () => {
    expect(validateServiceUrl("X_URL", undefined, production)).toBeNull();
    expect(validateServiceUrl("X_URL", "", production)).toBeNull();
  });

  it("accepts an https URL, with or without a path", () => {
    expect(
      validateServiceUrl("X_URL", "https://hooks.example.com", production),
    ).toBeNull();
    expect(
      validateServiceUrl(
        "X_URL",
        "https://hooks.example.com/v1/events",
        production,
      ),
    ).toBeNull();
  });

  it("rejects a value that is not a URL and names the variable", () => {
    expect(validateServiceUrl("X_URL", "not a url", production)).toBe(
      "X_URL must be a valid URL",
    );
  });

  it("rejects http in production, even for localhost", () => {
    expect(
      validateServiceUrl("X_URL", "http://example.com", production),
    ).toMatch(/must use https/);
    expect(
      validateServiceUrl("X_URL", "http://localhost:4000", production),
    ).toMatch(/must use https/);
  });

  it("allows http for localhost and 127.0.0.1 outside production", () => {
    expect(
      validateServiceUrl("X_URL", "http://localhost:4000/hook", development),
    ).toBeNull();
    expect(
      validateServiceUrl("X_URL", "http://127.0.0.1:4000", development),
    ).toBeNull();
    expect(validateServiceUrl("X_URL", "http://localhost", {})).toBeNull();
  });

  it("rejects http for any other host outside production", () => {
    expect(
      validateServiceUrl("X_URL", "http://hooks.example.com", development),
    ).toMatch(/must use https/);
    expect(
      validateServiceUrl("X_URL", "http://localhost.evil.test", development),
    ).toMatch(/must use https/);
  });

  it("rejects other schemes", () => {
    expect(
      validateServiceUrl("X_URL", "ftp://hooks.example.com", development),
    ).toMatch(/must use https/);
    expect(
      validateServiceUrl("X_URL", "javascript:alert(1)", development),
    ).toMatch(/must use https/);
  });

  it("rejects credentials without echoing them", () => {
    const message = validateServiceUrl(
      "X_URL",
      "https://user:hunter2@hooks.example.com",
      production,
    );
    expect(message).toBe("X_URL must not contain credentials");
    expect(message).not.toContain("hunter2");
    expect(
      validateServiceUrl("X_URL", "https://user@hooks.example.com", production),
    ).toMatch(/credentials/);
  });

  it("rejects a query, a fragment and a dangling separator", () => {
    for (const value of [
      "https://hooks.example.com/?token=abc",
      "https://hooks.example.com/#frag",
      "https://hooks.example.com/?",
      "https://hooks.example.com#",
    ]) {
      expect(validateServiceUrl("X_URL", value, production)).toMatch(
        /query or fragment/,
      );
    }
  });

  describe("originOnly", () => {
    it("accepts a bare origin with or without the trailing slash", () => {
      expect(
        validateServiceUrl("B_URL", "https://billing.example.com", production, {
          originOnly: true,
        }),
      ).toBeNull();
      expect(
        validateServiceUrl(
          "B_URL",
          "https://billing.example.com/",
          production,
          { originOnly: true },
        ),
      ).toBeNull();
    });

    it("rejects a path", () => {
      expect(
        validateServiceUrl(
          "B_URL",
          "https://billing.example.com/app",
          production,
          { originOnly: true },
        ),
      ).toBe("B_URL must be a bare origin (no path)");
    });
  });
});

describe("parseNewOrgEntitlements", () => {
  it("returns the parsed entitlements", () => {
    expect(
      parseNewOrgEntitlements({ NEW_ORG_ENTITLEMENTS: ENTITLEMENTS }),
    ).toEqual({ features: ["api_keys"], maxAssets: 100, maxUsers: 3 });
  });

  it("accepts unlimited limits", () => {
    expect(
      parseNewOrgEntitlements({
        NEW_ORG_ENTITLEMENTS:
          '{"features":[],"maxAssets":null,"maxUsers":null}',
      }),
    ).toEqual({ features: [], maxAssets: null, maxUsers: null });
  });

  it("parses on every call and hands out a fresh object", () => {
    const env = { NEW_ORG_ENTITLEMENTS: ENTITLEMENTS };
    expect(parseNewOrgEntitlements(env)).not.toBe(parseNewOrgEntitlements(env));
  });

  it("throws when it is missing or blank", () => {
    expect(() => parseNewOrgEntitlements({})).toThrow(
      "NEW_ORG_ENTITLEMENTS is not set",
    );
    expect(() => parseNewOrgEntitlements({ NEW_ORG_ENTITLEMENTS: "" })).toThrow(
      "NEW_ORG_ENTITLEMENTS is not set",
    );
    expect(() =>
      parseNewOrgEntitlements({ NEW_ORG_ENTITLEMENTS: "   " }),
    ).toThrow("NEW_ORG_ENTITLEMENTS is not set");
  });

  it("throws when it is not JSON", () => {
    expect(() =>
      parseNewOrgEntitlements({ NEW_ORG_ENTITLEMENTS: "{features: []}" }),
    ).toThrow("NEW_ORG_ENTITLEMENTS is not valid JSON");
  });

  it.each([
    [
      "an unknown feature",
      '{"features":["white_label"],"maxAssets":1,"maxUsers":1}',
      /features\.0/,
    ],
    [
      "an unknown key",
      '{"features":[],"maxAssets":1,"maxUsers":1,"plan":"pro"}',
      /NEW_ORG_ENTITLEMENTS is invalid/,
    ],
    [
      "a negative limit",
      '{"features":[],"maxAssets":-1,"maxUsers":1}',
      /maxAssets/,
    ],
    [
      "a fractional limit",
      '{"features":[],"maxAssets":1.5,"maxUsers":1}',
      /maxAssets/,
    ],
    ["a missing limit", '{"features":[]}', /maxAssets/],
    ["JSON null", "null", /\(root\)/],
    ["a JSON array", "[]", /\(root\)/],
  ])("throws for %s", (_label, value, pattern) => {
    expect(() =>
      parseNewOrgEntitlements({ NEW_ORG_ENTITLEMENTS: value }),
    ).toThrow(pattern);
  });
});

describe("parseSuperAdminEmails", () => {
  it("trims, lower-cases and drops empty entries", () => {
    expect(parseSuperAdminEmails(" , A@x.io ,B@Y.io,")).toEqual([
      "a@x.io",
      "b@y.io",
    ]);
  });

  it("returns an empty list for unset and blank values", () => {
    expect(parseSuperAdminEmails(undefined)).toEqual([]);
    expect(parseSuperAdminEmails("  ,  ")).toEqual([]);
  });
});

describe("validateControlPlaneConfig", () => {
  it("accepts a complete cloud configuration", () => {
    expect(validateControlPlaneConfig(ok)).toEqual([]);
  });

  it("accepts a self-hosted environment that sets nothing", () => {
    expect(validateControlPlaneConfig({ NODE_ENV: "production" })).toEqual([]);
  });

  it("does not require entitlements or super-admins without the secret", () => {
    expect(
      validateControlPlaneConfig({
        NODE_ENV: "production",
        SUPER_ADMIN_EMAILS: "",
      }),
    ).toEqual([]);
  });

  describe("secrets", () => {
    it("requires at least 32 characters", () => {
      expect(MIN_SECRET_LENGTH).toBe(32);
      expect(
        validateControlPlaneConfig({
          ...ok,
          CONTROL_PLANE_SECRET: "c".repeat(31),
        }),
      ).toEqual(["CONTROL_PLANE_SECRET must be at least 32 characters long"]);
      expect(
        validateControlPlaneConfig({
          ...ok,
          CONTROL_PLANE_SECRET: "c".repeat(32),
        }),
      ).toEqual([]);
    });

    it("never echoes the secret", () => {
      const errors = validateControlPlaneConfig({
        ...ok,
        CONTROL_PLANE_SECRET: "hunter2",
      });
      expect(errors).toHaveLength(1);
      expect(errors[0]).not.toContain("hunter2");
    });

    it("accepts a valid previous secret that differs from the current one", () => {
      expect(
        validateControlPlaneConfig({
          ...ok,
          CONTROL_PLANE_SECRET_PREVIOUS: PREVIOUS,
        }),
      ).toEqual([]);
    });

    it("requires 32 characters for the previous secret too", () => {
      expect(
        validateControlPlaneConfig({
          ...ok,
          CONTROL_PLANE_SECRET_PREVIOUS: "p".repeat(31),
        }),
      ).toEqual([
        "CONTROL_PLANE_SECRET_PREVIOUS must be at least 32 characters long",
      ]);
    });

    it("rejects a previous secret without a current one", () => {
      expect(
        validateControlPlaneConfig({
          NODE_ENV: "production",
          CONTROL_PLANE_SECRET_PREVIOUS: PREVIOUS,
        }),
      ).toEqual([
        "CONTROL_PLANE_SECRET_PREVIOUS is set but CONTROL_PLANE_SECRET is not",
      ]);
    });

    it("rejects a previous secret equal to the current one", () => {
      expect(
        validateControlPlaneConfig({
          ...ok,
          CONTROL_PLANE_SECRET_PREVIOUS: SECRET,
        }),
      ).toEqual([
        "CONTROL_PLANE_SECRET_PREVIOUS must differ from CONTROL_PLANE_SECRET",
      ]);
    });
  });

  describe("with the secret set", () => {
    it("requires NEW_ORG_ENTITLEMENTS", () => {
      expect(
        validateControlPlaneConfig({ ...ok, NEW_ORG_ENTITLEMENTS: undefined }),
      ).toEqual(["NEW_ORG_ENTITLEMENTS is not set"]);
    });

    it("rejects NEW_ORG_ENTITLEMENTS that is not JSON or fails the schema", () => {
      expect(
        validateControlPlaneConfig({ ...ok, NEW_ORG_ENTITLEMENTS: "nope" }),
      ).toEqual(["NEW_ORG_ENTITLEMENTS is not valid JSON"]);
      expect(
        validateControlPlaneConfig({
          ...ok,
          NEW_ORG_ENTITLEMENTS: '{"features":["white_label"]}',
        })[0],
      ).toMatch(/^NEW_ORG_ENTITLEMENTS is invalid/);
    });

    it("requires at least one super-admin address", () => {
      const expected = [
        "SUPER_ADMIN_EMAILS must list at least one email address when CONTROL_PLANE_SECRET is set",
      ];
      expect(
        validateControlPlaneConfig({ ...ok, SUPER_ADMIN_EMAILS: undefined }),
      ).toEqual(expected);
      expect(
        validateControlPlaneConfig({ ...ok, SUPER_ADMIN_EMAILS: " , " }),
      ).toEqual(expected);
    });

    it("does not count an entry that is not an email address", () => {
      expect(
        validateControlPlaneConfig({ ...ok, SUPER_ADMIN_EMAILS: "admin" }),
      ).toHaveLength(1);
      expect(
        validateControlPlaneConfig({
          ...ok,
          SUPER_ADMIN_EMAILS: "admin, Operator@Example.com ",
        }),
      ).toEqual([]);
    });
  });

  describe("service URLs", () => {
    it("accepts a valid webhook URL and billing origin", () => {
      expect(
        validateControlPlaneConfig({
          ...ok,
          CONTROL_PLANE_WEBHOOK_URL: "https://cp.example.com/events",
          BILLING_URL: "https://billing.example.com",
        }),
      ).toEqual([]);
    });

    it("rejects an http webhook URL in production", () => {
      expect(
        validateControlPlaneConfig({
          ...ok,
          CONTROL_PLANE_WEBHOOK_URL: "http://cp.example.com/events",
        }),
      ).toEqual([
        "CONTROL_PLANE_WEBHOOK_URL must use https (http is allowed only for localhost outside production)",
      ]);
    });

    it("allows an http localhost webhook URL outside production", () => {
      expect(
        validateControlPlaneConfig({
          ...ok,
          NODE_ENV: "development",
          CONTROL_PLANE_WEBHOOK_URL: "http://localhost:4000/events",
        }),
      ).toEqual([]);
    });

    it("rejects a billing URL with a path", () => {
      expect(
        validateControlPlaneConfig({
          ...ok,
          BILLING_URL: "https://billing.example.com/portal",
        }),
      ).toEqual(["BILLING_URL must be a bare origin (no path)"]);
    });

    it("rejects credentials and queries in either URL", () => {
      expect(
        validateControlPlaneConfig({
          ...ok,
          CONTROL_PLANE_WEBHOOK_URL: "https://u:p@cp.example.com",
          BILLING_URL: "https://billing.example.com/?x=1",
        }),
      ).toEqual([
        "CONTROL_PLANE_WEBHOOK_URL must not contain credentials",
        "BILLING_URL must not contain a query or fragment",
      ]);
    });
  });

  it("reports every problem at once", () => {
    const errors = validateControlPlaneConfig({
      NODE_ENV: "production",
      CONTROL_PLANE_SECRET: "short",
      CONTROL_PLANE_SECRET_PREVIOUS: "tiny",
      BILLING_URL: "ftp://billing.example.com",
    });
    expect(errors).toEqual([
      "CONTROL_PLANE_SECRET must be at least 32 characters long",
      "CONTROL_PLANE_SECRET_PREVIOUS must be at least 32 characters long",
      "NEW_ORG_ENTITLEMENTS is not set",
      "SUPER_ADMIN_EMAILS must list at least one email address when CONTROL_PLANE_SECRET is set",
      "BILLING_URL must use https (http is allowed only for localhost outside production)",
    ]);
  });
});
