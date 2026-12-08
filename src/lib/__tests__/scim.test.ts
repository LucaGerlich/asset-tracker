import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { stubCloudMode } from "../../../tests/setup/cloud-mode";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/org-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/org-access")>()),
  getOrgAccess: vi.fn(),
}));

import prisma from "@/lib/prisma";
import { getOrgAccess, type OrgAccess } from "@/lib/org-access";
import { GATED_FEATURES, type GatedFeature } from "@/lib/entitlements-shared";
import type { OrgStatus } from "@/lib/org-suspension";
import {
  authenticateScim,
  authorizeScimOrg,
  scimEmailRejection,
  scimTokenDigest,
} from "@/lib/scim";
import { EmailConflictError } from "@/lib/email-ownership";
import { ForbiddenError, NotFoundError } from "@/lib/errors";

describe("scimEmailRejection", () => {
  it("maps an email conflict to a SCIM 409", async () => {
    const response = scimEmailRejection(new EmailConflictError());

    expect(response?.status).toBe(409);
    expect(response?.headers.get("Content-Type")).toBe("application/scim+json");
    await expect(response?.json()).resolves.toEqual({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
      detail: "Email is already in use",
      status: 409,
    });
  });

  it("maps a reserved address to a SCIM 403", async () => {
    const response = scimEmailRejection(
      new ForbiddenError("not_super_admin", "This email address is reserved"),
    );

    expect(response?.status).toBe(403);
    expect(response?.headers.get("Content-Type")).toBe("application/scim+json");
    await expect(response?.json()).resolves.toEqual({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
      detail: "Forbidden: This email address is reserved",
      status: 403,
    });
  });

  it.each([
    ["another application error", new NotFoundError()],
    ["a plain error", new Error("connection refused")],
    ["a non-error value", "boom"],
  ])("returns null for %s so the caller keeps its own handling", (_, error) => {
    expect(scimEmailRejection(error)).toBeNull();
  });
});

describe("authenticateScim token hashing", () => {
  const mockPrisma = vi.mocked(prisma, true);
  const bearer = (token: string) =>
    new Request("http://localhost/api/scim/v2/Users", {
      headers: { authorization: `Bearer ${token}` },
    });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getOrgAccess).mockResolvedValue({
      status: "active",
      entitlements: {
        features: [...GATED_FEATURES],
        maxAssets: null,
        maxUsers: null,
      },
    });
    mockPrisma.scimToken.findFirst.mockResolvedValue(null);
    mockPrisma.scimToken.findMany.mockResolvedValue([]);
  });

  it("matches a stored digest by hashing the presented token", async () => {
    mockPrisma.scimToken.findFirst.mockResolvedValue({
      id: "t1",
      token: scimTokenDigest("scim-secret"),
      organizationId: "org-1",
    } as never);

    const result = await authenticateScim(bearer("scim-secret"));

    expect(mockPrisma.scimToken.findFirst).toHaveBeenCalledWith({
      where: { token: scimTokenDigest("scim-secret") },
      select: { id: true, organizationId: true },
    });
    expect(result).toEqual({ organizationId: "org-1" });
    expect(mockPrisma.scimToken.update).not.toHaveBeenCalled();
  });

  it("accepts a legacy plaintext row and rewrites it to its digest", async () => {
    mockPrisma.scimToken.findMany.mockResolvedValue([
      { id: "t2", token: "legacy-plain", organizationId: "org-2" },
    ] as never);

    const result = await authenticateScim(bearer("legacy-plain"));

    expect(result).toEqual({ organizationId: "org-2" });
    expect(mockPrisma.scimToken.update).toHaveBeenCalledWith({
      where: { id: "t2" },
      data: { token: scimTokenDigest("legacy-plain") },
    });
  });

  it("rejects a token that matches neither a digest nor a legacy row", async () => {
    mockPrisma.scimToken.findMany.mockResolvedValue([
      { id: "t3", token: scimTokenDigest("other"), organizationId: "org-3" },
    ] as never);

    const result = await authenticateScim(bearer("wrong"));

    expect(result).toBeInstanceOf(Response);
    expect((result as Response).status).toBe(401);
    expect(mockPrisma.scimToken.update).not.toHaveBeenCalled();
  });

  it("does not accept the stored digest itself as a bearer token", async () => {
    const digest = scimTokenDigest("scim-secret");
    mockPrisma.scimToken.findMany.mockResolvedValue([
      { id: "t1", token: digest, organizationId: "org-1" },
    ] as never);

    const result = await authenticateScim(bearer(digest));

    expect((result as Response).status).toBe(401);
  });
});

const mockPrisma = vi.mocked(prisma, true);
const mockAccess = vi.mocked(getOrgAccess);

const ORG = "org-uuid-001";

function access(
  status: OrgStatus,
  features: readonly GatedFeature[] = GATED_FEATURES,
): OrgAccess {
  return {
    status,
    entitlements: { features: [...features], maxAssets: null, maxUsers: null },
  };
}

async function scimDenial(result: unknown) {
  expect(result).toBeInstanceOf(Response);
  const response = result as Response;
  return {
    status: response.status,
    contentType: response.headers.get("Content-Type"),
    body: (await response.json()) as {
      schemas: string[];
      detail: string;
      status: number;
    },
  };
}

describe("authorizeScimOrg", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockAccess.mockResolvedValue(access("active"));
  });

  it.each<[OrgStatus, string]>([
    ["active", "GET"],
    ["active", "POST"],
    ["active", "DELETE"],
    ["read_only", "GET"],
  ])(
    "lets an organization with status %s and SCIM through on %s",
    async (status, method) => {
      mockAccess.mockResolvedValue(access(status));

      await expect(authorizeScimOrg(ORG, method)).resolves.toEqual({
        organizationId: ORG,
      });
    },
  );

  it.each<[OrgStatus, string]>([
    ["read_only", "POST"],
    ["read_only", "PATCH"],
    ["read_only", "DELETE"],
    ["locked_out", "GET"],
    ["locked_out", "POST"],
  ])(
    "refuses an organization with status %s on %s as suspended",
    async (status, method) => {
      mockAccess.mockResolvedValue(access(status));

      const denial = await scimDenial(await authorizeScimOrg(ORG, method));

      expect(denial.status).toBe(403);
      expect(denial.contentType).toBe("application/scim+json");
      expect(denial.body).toEqual({
        schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
        detail: "Organization suspended",
        status: 403,
      });
    },
  );

  it.each(["GET", "POST", "PUT", "PATCH", "DELETE"])(
    "refuses an organization without the scim feature on %s",
    async (method) => {
      mockAccess.mockResolvedValue(access("active", ["api_keys"]));

      const denial = await scimDenial(await authorizeScimOrg(ORG, method));

      expect(denial.status).toBe(403);
      expect(denial.contentType).toBe("application/scim+json");
      expect(denial.body).toEqual({
        schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
        detail: "SCIM is not available for your organization",
        status: 403,
      });
    },
  );

  it("reports a suspension before a missing entitlement", async () => {
    mockAccess.mockResolvedValue(access("locked_out", []));

    const denial = await scimDenial(await authorizeScimOrg(ORG, "GET"));

    expect(denial.body.detail).toBe("Organization suspended");
  });

  it("reads the access of the given organization exactly once", async () => {
    await authorizeScimOrg(ORG, "GET");

    expect(mockAccess).toHaveBeenCalledTimes(1);
    expect(mockAccess).toHaveBeenCalledWith(ORG);
  });
});

describe("authenticateScim entitlement and the legacy global token", () => {
  const request = () =>
    new Request("http://localhost/api/scim/v2/Users", {
      headers: { authorization: "Bearer legacy-token" },
    });

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.scimToken.findFirst.mockResolvedValue(null);
    mockPrisma.scimToken.findMany.mockResolvedValue([]);
    mockPrisma.system_settings.findUnique.mockResolvedValue({
      settingValue: "legacy-token",
      isEncrypted: false,
    } as never);
    mockPrisma.organization.findFirst.mockResolvedValue({
      id: "org-legacy",
    } as never);
    mockAccess.mockResolvedValue(access("active"));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("applies the entitlement check to a hashed per-organization token", async () => {
    mockPrisma.scimToken.findFirst.mockResolvedValue({
      id: "t1",
      organizationId: ORG,
    } as never);
    mockAccess.mockResolvedValue(access("active", []));

    const denial = await scimDenial(await authenticateScim(request()));

    expect(denial.status).toBe(403);
    expect(denial.body.detail).toBe(
      "SCIM is not available for your organization",
    );
    expect(mockAccess).toHaveBeenCalledWith(ORG);
  });

  it("still accepts the legacy token outside cloud mode", async () => {
    await expect(authenticateScim(request())).resolves.toEqual({
      organizationId: "org-legacy",
    });
    expect(mockAccess).toHaveBeenCalledWith("org-legacy");
  });

  it("applies the entitlement check to the legacy token too", async () => {
    mockAccess.mockResolvedValue(access("active", []));

    const denial = await scimDenial(await authenticateScim(request()));

    expect(denial.status).toBe(403);
    expect(denial.body.detail).toBe(
      "SCIM is not available for your organization",
    );
  });

  it("refuses the legacy token in cloud mode before reading the setting", async () => {
    stubCloudMode();

    const denial = await scimDenial(await authenticateScim(request()));

    expect(denial.status).toBe(401);
    expect(denial.contentType).toBe("application/scim+json");
    expect(denial.body.detail).toBe("Invalid bearer token");
    expect(mockPrisma.system_settings.findUnique).not.toHaveBeenCalled();
    expect(mockPrisma.organization.findFirst).not.toHaveBeenCalled();
    expect(mockAccess).not.toHaveBeenCalled();
  });

  it("still accepts a per-organization token in cloud mode", async () => {
    stubCloudMode();
    mockPrisma.scimToken.findMany.mockResolvedValue([
      { id: "t9", token: "legacy-token", organizationId: ORG },
    ] as never);

    await expect(authenticateScim(request())).resolves.toEqual({
      organizationId: ORG,
    });
    expect(mockAccess).toHaveBeenCalledWith(ORG);
  });
});
