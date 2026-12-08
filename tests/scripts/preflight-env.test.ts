import { readFileSync } from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

/**
 * scripts/preflight-env.ts runs main() when it is imported. These tests import
 * it with its only dependency, the environment validation, replaced by a stub:
 * the script reads no database and no real environment this way. It must never
 * be run from a shell here, where Bun would load the local .env.
 */

const ROOT = path.resolve(__dirname, "../..");
const read = (relative: string): string =>
  readFileSync(path.join(ROOT, relative), "utf8");

const state = vi.hoisted(() => ({
  /** NODE_ENV at the moment the stubbed validation module was loaded. */
  nodeEnvAtImport: undefined as string | undefined,
  errors: [] as string[],
  warnings: [] as string[],
  failure: undefined as Error | undefined,
}));

vi.mock("@/lib/env-validation", () => {
  state.nodeEnvAtImport = process.env.NODE_ENV;
  return {
    validateEnvironment: () => {
      if (state.failure) throw state.failure;
      return {
        valid: state.errors.length === 0,
        errors: state.errors,
        warnings: state.warnings,
        variables: {},
      };
    },
  };
});

/** Imports the script and waits until it has reported its outcome. */
async function runPreflight(): Promise<void> {
  vi.resetModules();
  await import("../../scripts/preflight-env");
  await vi.waitFor(() => {
    const finished =
      vi.mocked(process.exit).mock.calls.length > 0 ||
      vi.mocked(console.log).mock.calls.length > 0;
    expect(finished).toBe(true);
  });
}

beforeEach(() => {
  state.nodeEnvAtImport = undefined;
  state.errors = [];
  state.warnings = [];
  state.failure = undefined;
  vi.stubEnv("NODE_ENV", "test");
  vi.spyOn(process, "exit").mockImplementation((() => undefined) as never);
  vi.spyOn(console, "log").mockImplementation(() => undefined);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("scripts/preflight-env.ts", () => {
  it("forces production before the validation module is loaded", async () => {
    await runPreflight();

    expect(state.nodeEnvAtImport).toBe("production");
  });

  it("passes without exiting when the environment is valid", async () => {
    await runPreflight();

    expect(console.log).toHaveBeenCalledWith("Environment preflight passed.");
    expect(process.exit).not.toHaveBeenCalled();
  });

  it("prints every error and exits 1 when the environment is invalid", async () => {
    state.errors = [
      "Missing required environment variable: CRON_SECRET",
      "BILLING_URL must be a bare origin (no path)",
    ];

    await runPreflight();

    expect(console.error).toHaveBeenCalledWith("Environment preflight failed:");
    expect(console.error).toHaveBeenCalledWith(
      "  - Missing required environment variable: CRON_SECRET",
    );
    expect(console.error).toHaveBeenCalledWith(
      "  - BILLING_URL must be a bare origin (no path)",
    );
    expect(process.exit).toHaveBeenCalledWith(1);
    expect(console.log).not.toHaveBeenCalled();
  });

  it("prints warnings without failing", async () => {
    state.warnings = ["Invalid value for EMAIL_FROM: Must be a valid email"];

    await runPreflight();

    expect(console.warn).toHaveBeenCalledWith(
      "warning: Invalid value for EMAIL_FROM: Must be a valid email",
    );
    expect(process.exit).not.toHaveBeenCalled();
  });

  it("exits 1 when the validation itself throws", async () => {
    state.failure = new Error("boom");

    await runPreflight();

    expect(console.error).toHaveBeenCalledWith("boom");
    expect(process.exit).toHaveBeenCalledWith(1);
  });

  it("imports the validation module only dynamically and opens no database", () => {
    // A static import is hoisted above the NODE_ENV assignment, and ENV_CONFIG
    // fixes ENCRYPTION_KEY.required when the module is evaluated.
    const source = read("scripts/preflight-env.ts");

    expect(source).not.toMatch(/^import[^\n]*env-validation/m);
    expect(source).not.toMatch(/@\/lib\/prisma|@prisma\/client|from "pg"/);
  });
});

describe("validation under a forced production NODE_ENV", () => {
  it("enforces the production-only rules the preflight relies on", async () => {
    vi.doUnmock("@/lib/env-validation");
    vi.resetModules();
    // What the script does: set NODE_ENV first, then import the module fresh.
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("ENCRYPTION_KEY", undefined);
    vi.stubEnv("BILLING_URL", "http://localhost:3000");

    const { validateEnvironment } = await import("@/lib/env-validation");
    const { errors } = validateEnvironment();

    expect(errors.some((error) => error.includes("ENCRYPTION_KEY"))).toBe(true);
    expect(errors).toContain(
      "BILLING_URL must use https (http is allowed only for localhost outside production)",
    );
  });
});

describe("build wiring", () => {
  it("vercel.json runs the preflight in the production branch, before migrating", () => {
    const { buildCommand } = JSON.parse(read("vercel.json")) as {
      buildCommand: string;
    };

    expect(buildCommand).toContain(
      '[ "$VERCEL_ENV" = "production" ]; then bun scripts/preflight-env.ts && prisma migrate deploy && LICENCE_KEY_BACKFILL_CONFIRM=yes bun scripts/encrypt-licence-keys.ts; fi',
    );
    expect(buildCommand.indexOf("preflight-env")).toBeLessThan(
      buildCommand.indexOf("prisma migrate deploy"),
    );
    expect(buildCommand.indexOf("prisma migrate deploy")).toBeLessThan(
      buildCommand.indexOf("encrypt-licence-keys"),
    );
  });

  it("package.json build does not run the preflight", () => {
    // CI and the Docker builder build without production secrets.
    const { scripts } = JSON.parse(read("package.json")) as {
      scripts: Record<string, string>;
    };

    expect(scripts.build).not.toContain("preflight");
  });
});
