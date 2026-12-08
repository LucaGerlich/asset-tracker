import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");

import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import {
  DEPLOYMENT_MODE_KEY,
  assertDeploymentMarker,
  readDeploymentMarker,
  warnIfSelfHostedSet,
} from "@/lib/deployment-marker";
import { stubCloudMode } from "../../../tests/setup/cloud-mode";

const mockPrisma = vi.mocked(prisma, true);

beforeEach(() => {
  vi.clearAllMocks();
  // CI or a developer shell may have either variable set.
  vi.stubEnv("CONTROL_PLANE_SECRET", undefined);
  vi.stubEnv("SELF_HOSTED", undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("DEPLOYMENT_MODE_KEY", () => {
  it("is the key the cut-over script writes and the settings routes refuse", () => {
    expect(DEPLOYMENT_MODE_KEY).toBe("deployment.mode");
  });
});

describe("assertDeploymentMarker", () => {
  it("refuses to start when the database is marked cloud and the secret is missing", () => {
    expect(() => assertDeploymentMarker("cloud")).toThrow(
      "Refusing to start: this database belongs to a cloud deployment, but CONTROL_PLANE_SECRET is not set",
    );
  });

  it("starts when the database is marked cloud and the secret is set", () => {
    stubCloudMode();

    expect(() => assertDeploymentMarker("cloud")).not.toThrow();
  });

  it("starts when there is no marker (every self-hosted database)", () => {
    expect(() => assertDeploymentMarker(null)).not.toThrow();
  });

  it.each(["", "self-hosted", "Cloud", "true"])(
    "starts for the unrelated marker value %j",
    (marker) => {
      expect(() => assertDeploymentMarker(marker)).not.toThrow();
    },
  );
});

describe("readDeploymentMarker", () => {
  it("reads only the marker row, once", async () => {
    mockPrisma.system_settings.findUnique.mockResolvedValue({
      settingValue: "cloud",
    } as never);

    await expect(readDeploymentMarker()).resolves.toBe("cloud");

    expect(mockPrisma.system_settings.findUnique).toHaveBeenCalledTimes(1);
    expect(mockPrisma.system_settings.findUnique).toHaveBeenCalledWith({
      where: { settingKey: "deployment.mode" },
      select: { settingValue: true },
    });
  });

  it("returns null when there is no marker row", async () => {
    mockPrisma.system_settings.findUnique.mockResolvedValue(null);

    await expect(readDeploymentMarker()).resolves.toBeNull();
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("returns null when the row has no value", async () => {
    mockPrisma.system_settings.findUnique.mockResolvedValue({
      settingValue: null,
    } as never);

    await expect(readDeploymentMarker()).resolves.toBeNull();
  });

  it("logs a database error at error level and returns null instead of blocking start-up", async () => {
    const failure = new Error("connect ECONNREFUSED 127.0.0.1:5432");
    mockPrisma.system_settings.findUnique.mockRejectedValue(failure);

    await expect(readDeploymentMarker()).resolves.toBeNull();

    expect(logger.error).toHaveBeenCalledTimes(1);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining("deployment marker"),
      { error: failure },
    );
  });

  it("returns null when the system_settings table does not exist yet", async () => {
    mockPrisma.system_settings.findUnique.mockRejectedValue(
      new Error('relation "system_settings" does not exist'),
    );

    await expect(readDeploymentMarker()).resolves.toBeNull();
  });
});

describe("warnIfSelfHostedSet", () => {
  it("warns once that SELF_HOSTED is deprecated and ignored", () => {
    vi.stubEnv("SELF_HOSTED", "true");

    warnIfSelfHostedSet();

    expect(logger.warn).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringMatching(/SELF_HOSTED.*deprecated.*ignored/),
    );
  });

  it("warns for any value, including false and an empty string", () => {
    vi.stubEnv("SELF_HOSTED", "false");
    warnIfSelfHostedSet();
    vi.stubEnv("SELF_HOSTED", "");
    warnIfSelfHostedSet();

    expect(logger.warn).toHaveBeenCalledTimes(2);
  });

  it("stays silent when the variable is unset", () => {
    warnIfSelfHostedSet();

    expect(logger.warn).not.toHaveBeenCalled();
  });
});
