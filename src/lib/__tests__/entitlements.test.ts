import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  stubCloudMode,
  TEST_NEW_ORG_ENTITLEMENTS,
} from "../../../tests/setup/cloud-mode";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");

import prisma from "@/lib/prisma";
import { logger } from "@/lib/logger";
import { EntitlementError, ForbiddenError } from "@/lib/errors";
import { getSelfHostedPolicy } from "@/lib/self-hosted-policy";
import {
  getEffectiveEntitlements,
  hasFeature,
  parseStoredEntitlements,
  requireEntitlement,
  resolveEntitlements,
} from "@/lib/entitlements";

const mockPrisma = vi.mocked(prisma, true);

const POLICY = getSelfHostedPolicy().entitlements;

const PRO = {
  features: ["api_keys", "procurement"],
  maxAssets: 5000,
  maxUsers: 25,
};

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.organization.findUnique.mockResolvedValue(null as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("parseStoredEntitlements", () => {
  it("accepts a valid value untouched", () => {
    expect(parseStoredEntitlements(PRO)).toEqual({
      entitlements: PRO,
      droppedFeatures: [],
    });
  });

  it("drops unknown features, reports them and keeps the rest in canonical order", () => {
    expect(
      parseStoredEntitlements({
        features: ["procurement", "white_label", "api_keys", "sso", "api_keys"],
        maxAssets: null,
        maxUsers: 3,
      }),
    ).toEqual({
      entitlements: {
        features: ["api_keys", "procurement"],
        maxAssets: null,
        maxUsers: 3,
      },
      droppedFeatures: ["white_label", "sso"],
    });
  });

  it("ignores unknown keys instead of rejecting the value", () => {
    expect(
      parseStoredEntitlements({ ...PRO, plan: "professional" })?.entitlements,
    ).toEqual(PRO);
  });

  it.each([
    ["null", null],
    ["undefined", undefined],
    ["a string", "professional"],
    ["an array", []],
    [
      "features that are not a list",
      { features: "api_keys", maxAssets: null, maxUsers: null },
    ],
    [
      "a feature that is not a string",
      { features: [1], maxAssets: null, maxUsers: null },
    ],
    ["a negative limit", { features: [], maxAssets: -1, maxUsers: null }],
    ["a fractional limit", { features: [], maxAssets: 1.5, maxUsers: null }],
    ["a missing limit", { features: [], maxUsers: null }],
    ["a missing feature list", { maxAssets: null, maxUsers: null }],
  ])("returns null for %s", (_label, value) => {
    expect(parseStoredEntitlements(value)).toBeNull();
  });
});

describe("resolveEntitlements outside cloud mode", () => {
  it("ignores restrictive stored values", () => {
    expect(
      resolveEntitlements(
        { features: [], maxAssets: 0, maxUsers: 0 },
        { orgId: "org-1" },
      ),
    ).toEqual(POLICY);
  });

  it("ignores invalid stored values without logging", () => {
    expect(resolveEntitlements("garbage", { orgId: "org-1" })).toEqual(POLICY);
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("is unrestricted without an organization", () => {
    expect(resolveEntitlements(null, { orgId: null })).toEqual(POLICY);
  });

  it("hands out a copy, never the shared constant", () => {
    const result = resolveEntitlements(null, { orgId: null });

    expect(result).not.toBe(POLICY);
    expect(result.features).not.toBe(POLICY.features);
    expect(result).toEqual(POLICY);
  });
});

describe("resolveEntitlements in cloud mode", () => {
  beforeEach(() => {
    stubCloudMode();
  });

  it("returns a valid stored value", () => {
    expect(resolveEntitlements(PRO, { orgId: "org-1" })).toEqual(PRO);
  });

  it("filters unknown stored features and logs them with the org id", () => {
    const result = resolveEntitlements(
      { features: ["white_label", "scim"], maxAssets: 5, maxUsers: 2 },
      { orgId: "org-1" },
    );

    expect(result).toEqual({ features: ["scim"], maxAssets: 5, maxUsers: 2 });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining("unknown features"),
      expect.objectContaining({
        organizationId: "org-1",
        features: ["white_label"],
      }),
    );
  });

  it("uses the new-organization entitlements for a stored NULL (SQL NULL and JSON null both read as null)", () => {
    expect(resolveEntitlements(null, { orgId: "org-1" })).toEqual(
      TEST_NEW_ORG_ENTITLEMENTS,
    );
    expect(logger.error).not.toHaveBeenCalled();
  });

  it("uses the new-organization entitlements when the field was not selected", () => {
    expect(resolveEntitlements(undefined, { orgId: "org-1" })).toEqual(
      TEST_NEW_ORG_ENTITLEMENTS,
    );
  });

  it("uses the new-organization entitlements for an invalid shape and logs an error with the org id", () => {
    const result = resolveEntitlements(
      { features: "everything", maxAssets: null, maxUsers: null },
      { orgId: "org-1" },
    );

    expect(result).toEqual(TEST_NEW_ORG_ENTITLEMENTS);
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining("invalid"),
      expect.objectContaining({ organizationId: "org-1" }),
    );
  });

  it("gives a caller without an organization the new-organization entitlements, whatever else is passed", () => {
    expect(resolveEntitlements(null, { orgId: null })).toEqual(
      TEST_NEW_ORG_ENTITLEMENTS,
    );
    expect(resolveEntitlements(PRO, { orgId: null })).toEqual(
      TEST_NEW_ORG_ENTITLEMENTS,
    );
  });

  it("reads NEW_ORG_ENTITLEMENTS on every use", () => {
    const first = { features: ["api_keys"], maxAssets: 1, maxUsers: 1 };
    vi.stubEnv("NEW_ORG_ENTITLEMENTS", JSON.stringify(first));
    expect(resolveEntitlements(null, { orgId: "org-1" })).toEqual(first);

    vi.stubEnv(
      "NEW_ORG_ENTITLEMENTS",
      JSON.stringify(TEST_NEW_ORG_ENTITLEMENTS),
    );
    expect(resolveEntitlements(null, { orgId: "org-1" })).toEqual(
      TEST_NEW_ORG_ENTITLEMENTS,
    );
  });

  it.each([
    ["missing", ""],
    ["not JSON", "{nope"],
    [
      "not a valid value",
      JSON.stringify({
        features: ["white_label"],
        maxAssets: null,
        maxUsers: null,
      }),
    ],
  ])(
    "throws when NEW_ORG_ENTITLEMENTS is %s and it is needed",
    (_label, raw) => {
      vi.stubEnv("NEW_ORG_ENTITLEMENTS", raw);

      expect(() => resolveEntitlements(null, { orgId: "org-1" })).toThrow(
        /NEW_ORG_ENTITLEMENTS/,
      );
      expect(() => resolveEntitlements(null, { orgId: null })).toThrow(
        /NEW_ORG_ENTITLEMENTS/,
      );
    },
  );

  it("does not read NEW_ORG_ENTITLEMENTS when a valid value is stored", () => {
    vi.stubEnv("NEW_ORG_ENTITLEMENTS", "");

    expect(resolveEntitlements(PRO, { orgId: "org-1" })).toEqual(PRO);
  });
});

describe("getEffectiveEntitlements", () => {
  it("is unrestricted outside cloud mode and never queries", async () => {
    expect(await getEffectiveEntitlements("org-1")).toEqual(POLICY);
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it.each([null, ""])(
    "gives %j the new-organization entitlements in cloud mode without a query",
    async (orgId) => {
      stubCloudMode();

      expect(await getEffectiveEntitlements(orgId)).toEqual(
        TEST_NEW_ORG_ENTITLEMENTS,
      );
      expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
    },
  );

  it("reads only the entitlements column by primary key in cloud mode", async () => {
    stubCloudMode();
    mockPrisma.organization.findUnique.mockResolvedValue({
      entitlements: PRO,
    } as never);

    expect(await getEffectiveEntitlements("org-1")).toEqual(PRO);
    expect(mockPrisma.organization.findUnique).toHaveBeenCalledTimes(1);
    expect(mockPrisma.organization.findUnique).toHaveBeenCalledWith({
      where: { id: "org-1" },
      select: { entitlements: true },
    });
  });

  it("falls back to the new-organization entitlements for a missing row", async () => {
    stubCloudMode();

    expect(await getEffectiveEntitlements("org-gone")).toEqual(
      TEST_NEW_ORG_ENTITLEMENTS,
    );
  });
});

describe("hasFeature and requireEntitlement", () => {
  it("reports granted and missing features in cloud mode", async () => {
    stubCloudMode();
    mockPrisma.organization.findUnique.mockResolvedValue({
      entitlements: PRO,
    } as never);

    expect(await hasFeature("org-1", "procurement")).toBe(true);
    expect(await hasFeature("org-1", "scim")).toBe(false);
  });

  it("allows everything outside cloud mode, even for stale restrictive data", async () => {
    mockPrisma.organization.findUnique.mockResolvedValue({
      entitlements: { features: [], maxAssets: 0, maxUsers: 0 },
    } as never);

    expect(await hasFeature("org-1", "scim")).toBe(true);
    await expect(requireEntitlement("org-1", "scim")).resolves.toBeUndefined();
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it("resolves for a granted feature", async () => {
    stubCloudMode();
    mockPrisma.organization.findUnique.mockResolvedValue({
      entitlements: PRO,
    } as never);

    await expect(
      requireEntitlement("org-1", "api_keys"),
    ).resolves.toBeUndefined();
  });

  it("rejects with an EntitlementError for a missing feature", async () => {
    stubCloudMode();
    mockPrisma.organization.findUnique.mockResolvedValue({
      entitlements: PRO,
    } as never);

    const error = await requireEntitlement("org-1", "scim").catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(EntitlementError);
    expect(error).toBeInstanceOf(ForbiddenError);
    expect(error).toMatchObject({
      code: "feature_not_entitled",
      feature: "scim",
      statusCode: 403,
    });
  });

  it("uses a neutral denial message that names neither a plan nor a price", async () => {
    stubCloudMode();

    const error = await requireEntitlement("org-1", "scim").catch(
      (caught: unknown) => caught,
    );

    expect((error as Error).message).toBe(
      "Forbidden: This feature is not available for your organization",
    );
    expect((error as Error).message).not.toMatch(/plan|price|upgrade/i);
  });

  it("denies a caller without an organization the features the new-organization value lacks", async () => {
    stubCloudMode();

    await expect(requireEntitlement(null, "api_keys")).rejects.toBeInstanceOf(
      EntitlementError,
    );
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });
});
