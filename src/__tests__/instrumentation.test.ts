import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { PHASE_PRODUCTION_BUILD } from "next/constants";

vi.mock("@sentry/nextjs", () => ({ captureRequestError: vi.fn() }));
vi.mock("../../sentry.server.config", () => ({}));
vi.mock("../../sentry.edge.config", () => ({}));
vi.mock("@/lib/logger");
vi.mock("@/lib/prisma");
vi.mock("@/lib/env-validation", () => ({
  validateAndLogEnvironment: vi.fn(),
  validateEnvironment: vi.fn(),
}));

import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import {
  validateAndLogEnvironment,
  validateEnvironment,
} from "@/lib/env-validation";
import { register } from "@/instrumentation";
import { stubCloudMode } from "../../tests/setup/cloud-mode";

const mockPrisma = vi.mocked(prisma, true);
const mockValidateAndLog = vi.mocked(validateAndLogEnvironment);
const mockValidate = vi.mocked(validateEnvironment);

/** What the system_settings lookup of the marker returns. */
function storedMarker(settingValue: string | null): void {
  mockPrisma.system_settings.findUnique.mockResolvedValue(
    settingValue === null ? null : ({ settingValue } as never),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  mockValidateAndLog.mockReturnValue(true);
  mockValidate.mockReturnValue({
    valid: true,
    errors: [],
    warnings: [],
    variables: {},
  });
  storedMarker(null);
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv("NEXT_PHASE", "phase-production-server");
  vi.stubEnv("CONTROL_PLANE_SECRET", undefined);
  vi.stubEnv("SELF_HOSTED", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("register(): deployment marker guard", () => {
  it("refuses to start when the database is marked cloud and the secret is missing", async () => {
    storedMarker("cloud");

    await expect(register()).rejects.toThrow(
      "Refusing to start: this database belongs to a cloud deployment, but CONTROL_PLANE_SECRET is not set",
    );
  });

  it("starts when the database has no marker, after one lookup", async () => {
    await expect(register()).resolves.toBeUndefined();

    expect(mockPrisma.system_settings.findUnique).toHaveBeenCalledTimes(1);
    expect(mockPrisma.system_settings.findUnique).toHaveBeenCalledWith({
      where: { settingKey: "deployment.mode" },
      select: { settingValue: true },
    });
  });

  it("starts when the database is unreachable, and logs the failure", async () => {
    mockPrisma.system_settings.findUnique.mockRejectedValue(
      new Error("connect ECONNREFUSED 127.0.0.1:1"),
    );

    await expect(register()).resolves.toBeUndefined();

    expect(logger.error).toHaveBeenCalledTimes(1);
  });

  it("starts when the marker has an unrelated value", async () => {
    storedMarker("self-hosted");

    await expect(register()).resolves.toBeUndefined();
  });

  it("does not look up the marker in cloud mode: the secret is there", async () => {
    stubCloudMode();
    storedMarker("cloud");

    await expect(register()).resolves.toBeUndefined();

    expect(mockPrisma.system_settings.findUnique).not.toHaveBeenCalled();
  });

  it("skips the guard during next build, even with a cloud marker", async () => {
    vi.stubEnv("NEXT_PHASE", PHASE_PRODUCTION_BUILD);
    storedMarker("cloud");

    await expect(register()).resolves.toBeUndefined();

    expect(mockPrisma.system_settings.findUnique).not.toHaveBeenCalled();
  });

  it.each(["development", "test"])(
    "skips the guard when NODE_ENV is %s",
    async (nodeEnv) => {
      vi.stubEnv("NODE_ENV", nodeEnv);
      storedMarker("cloud");

      await expect(register()).resolves.toBeUndefined();

      expect(mockPrisma.system_settings.findUnique).not.toHaveBeenCalled();
    },
  );

  it("does nothing in the edge runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");
    storedMarker("cloud");

    await expect(register()).resolves.toBeUndefined();

    expect(mockValidateAndLog).not.toHaveBeenCalled();
    expect(mockPrisma.system_settings.findUnique).not.toHaveBeenCalled();
  });

  it("still refuses an invalid environment first, without a lookup", async () => {
    mockValidateAndLog.mockReturnValue(false);
    mockValidate.mockReturnValue({
      valid: false,
      errors: ["Missing required environment variable: CRON_SECRET"],
      warnings: [],
      variables: {},
    });

    await expect(register()).rejects.toThrow(
      "Refusing to start: environment validation failed — Missing required environment variable: CRON_SECRET",
    );
    expect(mockPrisma.system_settings.findUnique).not.toHaveBeenCalled();
  });
});

describe("register(): SELF_HOSTED deprecation", () => {
  it("warns once when SELF_HOSTED is set", async () => {
    vi.stubEnv("SELF_HOSTED", "true");

    await register();

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(/SELF_HOSTED.*deprecated.*ignored/),
    );
  });

  it("warns outside production too", async () => {
    vi.stubEnv("NODE_ENV", "development");
    vi.stubEnv("SELF_HOSTED", "true");

    await register();

    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it("does not run in the edge runtime", async () => {
    vi.stubEnv("NEXT_RUNTIME", "edge");
    vi.stubEnv("SELF_HOSTED", "true");

    await register();

    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("stays silent when SELF_HOSTED is unset", async () => {
    await register();

    expect(logger.warn).not.toHaveBeenCalled();
  });
});
