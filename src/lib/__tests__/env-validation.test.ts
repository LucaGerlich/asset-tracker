import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/logger", () => ({
  logger: {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  },
}));

import {
  ENV_CONFIG,
  validateEnvironment,
  getEnvVar,
  getOptionalEnvVar,
  getBoolEnvVar,
  getIntEnvVar,
} from "@/lib/env-validation";
import {
  TEST_CONTROL_PLANE_SECRET,
  stubCloudMode,
} from "../../../tests/setup/cloud-mode";

describe("env-validation", () => {
  beforeEach(() => {
    vi.stubEnv("DATABASE_URL", "postgresql://localhost:5432/testdb");
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    vi.stubEnv("BETTER_AUTH_SECRET", "a]3Kf9$mPqR7vLxW2nBtYcZeAsDgHjMk");
    vi.stubEnv("CRON_SECRET", "test-cron-secret-value");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  describe("published placeholder secrets", () => {
    const errorsFor = (name: string) =>
      validateEnvironment().errors.filter((e) => e.includes(name));

    it.each([
      "your-super-secret-key-here-generate-with-openssl-rand-base64-32",
      "replace-with-a-secret-of-at-least-32-characters",
      "please-ChangeMe-before-you-deploy-this-app",
      "please-change-me-before-you-deploy-this-app",
      "",
    ])("rejects BETTER_AUTH_SECRET %j", (value) => {
      vi.stubEnv("BETTER_AUTH_SECRET", value);

      expect(errorsFor("BETTER_AUTH_SECRET")).toHaveLength(1);
    });

    it.each(["your-cron-secret-here", "replace-with-your-cron-secret", ""])(
      "rejects CRON_SECRET %j",
      (value) => {
        vi.stubEnv("CRON_SECRET", value);

        expect(errorsFor("CRON_SECRET")).toHaveLength(1);
      },
    );

    it("says how to generate a secret and never repeats the value", () => {
      vi.stubEnv("CRON_SECRET", "your-cron-secret-here");

      const [error] = errorsFor("CRON_SECRET");

      expect(error).toContain("openssl rand");
      expect(error).not.toContain("your-cron-secret-here");
    });

    it("accepts generated secrets", () => {
      vi.stubEnv(
        "BETTER_AUTH_SECRET",
        "q0Zk3mX8vT1bN6yR4cJ9wE2sA7dF5gHhKpLuQiOoYtU=",
      );
      vi.stubEnv("CRON_SECRET", "ci-test-secret-not-real");

      expect(validateEnvironment().valid).toBe(true);
    });
  });

  describe("validateEnvironment", () => {
    it("returns valid=true when all required variables are set", () => {
      const result = validateEnvironment();

      expect(result.valid).toBe(true);
      expect(result.errors).toHaveLength(0);
    });

    it("does not require the legacy Stripe variables", () => {
      vi.stubEnv("STRIPE_SECRET_KEY", undefined);
      vi.stubEnv("STRIPE_WEBHOOK_SECRET", undefined);

      const result = validateEnvironment();

      expect(result.valid).toBe(true);
      expect(result.errors.some((e) => e.includes("STRIPE"))).toBe(false);
    });

    it("reports a Stripe secret key without the webhook secret as an error", () => {
      vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_dummy_key_for_unit_tests");
      vi.stubEnv("STRIPE_WEBHOOK_SECRET", "");

      const result = validateEnvironment();

      expect(result.valid).toBe(false);
      expect(
        result.errors.some((e) => e.includes("STRIPE_WEBHOOK_SECRET")),
      ).toBe(true);
    });

    it("masks the Stripe secrets when they are set", () => {
      vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_dummy_key_for_unit_tests");

      const { variables } = validateEnvironment();

      expect(variables["STRIPE_SECRET_KEY"].masked).toBe(true);
      expect(variables["STRIPE_SECRET_KEY"].value).toContain("****");
    });

    it("returns errors for missing required variables", () => {
      vi.unstubAllEnvs();
      // CI injects a real DATABASE_URL for the DB-backed suites; remove it explicitly.
      vi.stubEnv("DATABASE_URL", undefined);
      vi.stubEnv("BETTER_AUTH_URL", undefined);
      vi.stubEnv("BETTER_AUTH_SECRET", undefined);

      const result = validateEnvironment();

      expect(result.valid).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
      expect(result.errors.some((e) => e.includes("DATABASE_URL"))).toBe(true);
      expect(result.errors.some((e) => e.includes("BETTER_AUTH_URL"))).toBe(
        true,
      );
      expect(result.errors.some((e) => e.includes("BETTER_AUTH_SECRET"))).toBe(
        true,
      );
    });

    it("returns validation errors for invalid variable values", () => {
      vi.stubEnv("DATABASE_URL", "not-a-postgres-url");

      const result = validateEnvironment();

      expect(result.valid).toBe(false);
      expect(
        result.errors.some(
          (e) => e.includes("DATABASE_URL") && e.includes("Invalid"),
        ),
      ).toBe(true);
    });

    it("masks sensitive variable values in the result", () => {
      const result = validateEnvironment();

      const dbVar = result.variables["DATABASE_URL"];
      expect(dbVar.masked).toBe(true);
      expect(dbVar.value).not.toBe("postgresql://localhost:5432/testdb");
      expect(dbVar.value).toContain("****");
    });
  });

  describe("getEnvVar", () => {
    it("returns the value of a set environment variable", () => {
      vi.stubEnv("MY_TEST_VAR", "hello");

      expect(getEnvVar("MY_TEST_VAR")).toBe("hello");
    });

    it("throws an error when a required variable is missing", () => {
      expect(() => getEnvVar("COMPLETELY_UNDEFINED_VAR")).toThrow(
        "Environment variable COMPLETELY_UNDEFINED_VAR is not defined",
      );
    });

    it("returns the default value when the variable is missing and a default is provided", () => {
      expect(getEnvVar("COMPLETELY_UNDEFINED_VAR", "fallback")).toBe(
        "fallback",
      );
    });
  });

  describe("getOptionalEnvVar", () => {
    it("returns the value when the variable is set", () => {
      vi.stubEnv("OPTIONAL_VAR", "present");

      expect(getOptionalEnvVar("OPTIONAL_VAR")).toBe("present");
    });

    it("returns undefined when the variable is not set and no default is provided", () => {
      expect(getOptionalEnvVar("COMPLETELY_UNDEFINED_VAR")).toBeUndefined();
    });
  });

  describe("getBoolEnvVar", () => {
    it('returns true when the variable is set to "true"', () => {
      vi.stubEnv("BOOL_VAR", "true");

      expect(getBoolEnvVar("BOOL_VAR")).toBe(true);
    });

    it('returns false when the variable is set to "false"', () => {
      vi.stubEnv("BOOL_VAR", "false");

      expect(getBoolEnvVar("BOOL_VAR")).toBe(false);
    });

    it("returns the default value when the variable is not set", () => {
      expect(getBoolEnvVar("COMPLETELY_UNDEFINED_VAR")).toBe(false);
      expect(getBoolEnvVar("COMPLETELY_UNDEFINED_VAR", true)).toBe(true);
    });
  });

  describe("getIntEnvVar", () => {
    it("parses a valid integer string", () => {
      vi.stubEnv("INT_VAR", "42");

      expect(getIntEnvVar("INT_VAR")).toBe(42);
    });

    it("throws an error for non-numeric values", () => {
      vi.stubEnv("INT_VAR", "not-a-number");

      expect(() => getIntEnvVar("INT_VAR")).toThrow(
        "Environment variable INT_VAR is not a valid integer",
      );
    });
  });
});

describe("marketing site URL config", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("reports a marketing URL with a path as an error", () => {
    vi.stubEnv("NEXT_PUBLIC_MARKETING_URL", "https://example.com/site");
    const result = validateEnvironment();
    expect(
      result.errors.some((e) => e.includes("NEXT_PUBLIC_MARKETING_URL")),
    ).toBe(true);
  });
});

describe("control plane config", () => {
  const CONTROL_PLANE_VARIABLES = [
    "CONTROL_PLANE_SECRET",
    "CONTROL_PLANE_SECRET_PREVIOUS",
    "NEW_ORG_ENTITLEMENTS",
    "SUPER_ADMIN_EMAILS",
    "CONTROL_PLANE_WEBHOOK_URL",
    "BILLING_URL",
  ];

  /** Errors about any control-plane variable (the base variables stay out of it). */
  function controlPlaneErrors(errors: string[]): string[] {
    return errors.filter((error) =>
      CONTROL_PLANE_VARIABLES.some((name) => error.includes(name)),
    );
  }

  beforeEach(() => {
    for (const name of CONTROL_PLANE_VARIABLES) {
      vi.stubEnv(name, undefined);
    }
  });

  afterEach(() => vi.unstubAllEnvs());

  it("raises no control-plane error for a deployment that sets none", () => {
    expect(controlPlaneErrors(validateEnvironment().errors)).toEqual([]);
  });

  it("raises no control-plane error for a complete cloud configuration", () => {
    stubCloudMode();

    expect(controlPlaneErrors(validateEnvironment().errors)).toEqual([]);
  });

  it("reports a too-short control plane secret as an error", () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", "too-short");

    const result = validateEnvironment();

    expect(result.valid).toBe(false);
    expect(result.errors).toContain(
      "CONTROL_PLANE_SECRET must be at least 32 characters long",
    );
  });

  it("reports missing cloud variables as errors", () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", TEST_CONTROL_PLANE_SECRET);

    const result = validateEnvironment();

    expect(result.valid).toBe(false);
    expect(result.errors).toContain("NEW_ORG_ENTITLEMENTS is not set");
    expect(
      result.errors.some((error) => error.startsWith("SUPER_ADMIN_EMAILS")),
    ).toBe(true);
  });

  it("reports an invalid billing URL as an error", () => {
    vi.stubEnv("BILLING_URL", "https://billing.example.com/portal");

    expect(validateEnvironment().errors).toContain(
      "BILLING_URL must be a bare origin (no path)",
    );
  });

  it("masks the control plane secrets in the result", () => {
    stubCloudMode();
    vi.stubEnv("CONTROL_PLANE_SECRET_PREVIOUS", "p".repeat(48));

    const { variables } = validateEnvironment();

    for (const name of [
      "CONTROL_PLANE_SECRET",
      "CONTROL_PLANE_SECRET_PREVIOUS",
    ]) {
      expect(variables[name].masked).toBe(true);
      expect(variables[name].value).toContain("****");
    }
    expect(variables["CONTROL_PLANE_SECRET"].value).not.toBe(
      TEST_CONTROL_PLANE_SECRET,
    );
  });

  it("documents every control plane variable and never requires one", () => {
    const entries = ENV_CONFIG.filter((config) =>
      CONTROL_PLANE_VARIABLES.includes(config.name),
    );

    expect(entries.map((config) => config.name).sort()).toEqual(
      [...CONTROL_PLANE_VARIABLES].sort(),
    );
    expect(entries.every((config) => !config.required)).toBe(true);
  });
});
