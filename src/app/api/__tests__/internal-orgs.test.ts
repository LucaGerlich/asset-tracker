// src/app/api/__tests__/internal-orgs.test.ts
import {
  describe,
  it,
  expect,
  vi,
  beforeEach,
  afterEach,
  type Mock,
} from "vitest";
import { NextRequest } from "next/server";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";
import {
  TEST_CONTROL_PLANE_SECRET,
  TEST_NEW_ORG_ENTITLEMENTS,
  stubCloudMode,
} from "../../../../tests/setup/cloud-mode";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn(),
  AUDIT_ACTIONS: { UPDATE: "UPDATE" },
  AUDIT_ENTITIES: { ORGANIZATION: "Organization" },
}));
vi.mock("@/lib/control-plane/billing-contact", () => ({
  getBillingContacts: vi.fn(),
}));

import { GET as listOrgs } from "@/app/api/internal/orgs/route";
import { GET as getOrg } from "@/app/api/internal/orgs/[id]/route";
import { PUT as putEntitlements } from "@/app/api/internal/orgs/[id]/entitlements/route";
import { POST as postStatus } from "@/app/api/internal/orgs/[id]/status/route";
import prisma from "@/lib/prisma";
import { createAuditLog } from "@/lib/audit-log";
import { getBillingContacts } from "@/lib/control-plane/billing-contact";
import {
  internalOrgSelect,
  type InternalOrg,
  type InternalOrgRow,
} from "@/lib/control-plane/internal-org";

const mockPrisma = vi.mocked(prisma, true);
// Prisma's groupBy generics do not survive vi.mocked (TS2615), so these two
// mocks are typed loosely.
const assetGroupBy = prisma.asset.groupBy as unknown as Mock;
const userGroupBy = prisma.user.groupBy as unknown as Mock;
const mockBillingContacts = vi.mocked(getBillingContacts);

const NOW = new Date("2026-10-12T10:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const ORG_ID = "3f6c1f0e-8b0a-4c63-9d1e-2f5a7c9b1a10";
const ORG_B = "5a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const ORG_C = "6b2e3d4c-5f60-4b7c-9d8e-0f1a2b3c4d5e";
const PREVIOUS_SECRET = "previous-control-plane-secret-abcdefghijklmnop";
const CRON_SECRET = "cron-secret-that-is-long-enough-0123456789";

const STORED = { features: ["api_keys"], maxAssets: 100, maxUsers: 3 };
const VALID_BODY = {
  features: ["procurement", "api_keys"],
  maxAssets: 500,
  maxUsers: null,
};

const authorized = { authorization: `Bearer ${TEST_CONTROL_PLANE_SECRET}` };
const params = (id: string = ORG_ID) => ({ params: Promise.resolve({ id }) });

function orgRow(overrides: Partial<InternalOrgRow> = {}): InternalOrgRow {
  return {
    id: ORG_ID,
    name: "Acme",
    slug: "acme",
    createdAt: new Date("2026-09-01T08:00:00.000Z"),
    isActive: true,
    suspendedAt: null,
    lockedAt: null,
    entitlements: STORED,
    plan: "professional",
    stripeCustomerId: "cus_1",
    stripeSubscriptionId: "sub_1",
    trialEndsAt: null,
    ...overrides,
  };
}

/** Makes `row` the stored organization: reads return it, updates merge into it. */
function givenOrg(overrides: Partial<InternalOrgRow> = {}): InternalOrgRow {
  const row = orgRow(overrides);
  mockPrisma.organization.findUnique.mockResolvedValue(row as never);
  mockPrisma.organization.update.mockImplementation((async ({
    data,
  }: {
    data: Partial<InternalOrgRow>;
  }) => ({ ...row, ...data })) as never);
  return row;
}

type OrgBody = { org: InternalOrg };
type ListBody = { orgs: InternalOrg[]; nextCursor: string | null };
type ErrorBody = { error: string; code: string; issues?: unknown[] };

function listRequest(query = "", headers: Record<string, string> = authorized) {
  return createMockRequest(`/api/internal/orgs${query}`, { headers });
}

function putRequest(body: Record<string, unknown> = VALID_BODY, id = ORG_ID) {
  return createMockRequest(`/api/internal/orgs/${id}/entitlements`, {
    method: "PUT",
    body,
    headers: authorized,
  });
}

function statusRequest(body: Record<string, unknown>, id = ORG_ID) {
  return createMockRequest(`/api/internal/orgs/${id}/status`, {
    method: "POST",
    body,
    headers: authorized,
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  stubCloudMode();
  vi.stubEnv("CONTROL_PLANE_SECRET_PREVIOUS", "");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  givenOrg();
  mockPrisma.organization.findMany.mockResolvedValue([]);
  assetGroupBy.mockResolvedValue([] as never);
  userGroupBy.mockResolvedValue([] as never);
  mockBillingContacts.mockResolvedValue(new Map());
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
});

// -- Authentication ---------------------------------------------------------

type Call = (headers: Record<string, string>, id?: string) => Promise<Response>;

const CALLS: Array<[string, Call]> = [
  [
    "GET /api/internal/orgs",
    (headers) => listOrgs(createMockRequest("/api/internal/orgs", { headers })),
  ],
  [
    "GET /api/internal/orgs/:id",
    (headers, id = ORG_ID) =>
      getOrg(
        createMockRequest(`/api/internal/orgs/${id}`, { headers }),
        params(id),
      ),
  ],
  [
    "PUT /api/internal/orgs/:id/entitlements",
    (headers, id = ORG_ID) =>
      putEntitlements(
        createMockRequest(`/api/internal/orgs/${id}/entitlements`, {
          method: "PUT",
          body: VALID_BODY,
          headers,
        }),
        params(id),
      ),
  ],
  [
    "POST /api/internal/orgs/:id/status",
    (headers, id = ORG_ID) =>
      postStatus(
        createMockRequest(`/api/internal/orgs/${id}/status`, {
          method: "POST",
          body: { action: "lock" },
          headers,
        }),
        params(id),
      ),
  ],
];

function expectNoDatabaseAccess() {
  expect(mockPrisma.organization.findMany).not.toHaveBeenCalled();
  expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  expect(mockPrisma.organization.update).not.toHaveBeenCalled();
  expect(assetGroupBy).not.toHaveBeenCalled();
  expect(createAuditLog).not.toHaveBeenCalled();
}

describe.each(CALLS)("%s: authentication", (_name, call) => {
  it("answers 404 outside cloud mode before any other check", async () => {
    vi.stubEnv("CONTROL_PLANE_SECRET", "");

    // An invalid id and a valid-looking token: still 404, nothing else runs.
    const { status, body } = await parseResponse<ErrorBody>(
      await call(authorized, "not-a-uuid"),
    );

    expect(status).toBe(404);
    expect(body).toEqual({ error: "Not found", code: "not_found" });
    expectNoDatabaseAccess();
  });

  it("answers 401 without a token", async () => {
    const { status, body } = await parseResponse<ErrorBody>(await call({}));

    expect(status).toBe(401);
    expect(body).toEqual({ error: "Unauthorized", code: "unauthorized" });
    expectNoDatabaseAccess();
  });

  it("answers 401 for a wrong token", async () => {
    const res = await call({ authorization: "Bearer wrong-token" });
    expect(res.status).toBe(401);
    expectNoDatabaseAccess();
  });

  it("answers 401 before it validates the id", async () => {
    const res = await call({}, "not-a-uuid");
    expect(res.status).toBe(401);
  });

  it("never accepts CRON_SECRET as the token", async () => {
    vi.stubEnv("CRON_SECRET", CRON_SECRET);
    const res = await call({ authorization: `Bearer ${CRON_SECRET}` });
    expect(res.status).toBe(401);
    expectNoDatabaseAccess();
  });

  it("never accepts a session cookie", async () => {
    const res = await call({ cookie: "better-auth.session_token=abc.def" });
    expect(res.status).toBe(401);
    expectNoDatabaseAccess();
  });

  it("rejects an empty token while the previous secret is unset", async () => {
    expect((await call({ authorization: "Bearer " })).status).toBe(401);
    expect((await call({ authorization: "Bearer undefined" })).status).toBe(
      401,
    );
  });

  it("rejects the previous secret once it is unset", async () => {
    const res = await call({ authorization: `Bearer ${PREVIOUS_SECRET}` });
    expect(res.status).toBe(401);
  });

  it("accepts the previous secret while it is set", async () => {
    vi.stubEnv("CONTROL_PLANE_SECRET_PREVIOUS", PREVIOUS_SECRET);
    const res = await call({ authorization: `Bearer ${PREVIOUS_SECRET}` });
    expect(res.status).toBe(200);
  });

  it("accepts the current secret", async () => {
    expect((await call(authorized)).status).toBe(200);
  });
});

// -- GET /api/internal/orgs --------------------------------------------------

describe("GET /api/internal/orgs", () => {
  it("returns organizations oldest first with the default page size", async () => {
    mockPrisma.organization.findMany.mockResolvedValue([
      orgRow({ id: ORG_ID }),
      orgRow({ id: ORG_B, slug: "b" }),
    ] as never);

    const { status, body } = await parseResponse<ListBody>(
      await listOrgs(listRequest()),
    );

    expect(status).toBe(200);
    expect(body.orgs.map((org) => org.id)).toEqual([ORG_ID, ORG_B]);
    expect(body.nextCursor).toBeNull();
    expect(mockPrisma.organization.findMany).toHaveBeenCalledTimes(1);
    expect(mockPrisma.organization.findMany.mock.calls[0][0]).toEqual({
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: 101,
      select: internalOrgSelect,
    });
  });

  it("returns the full wire shape of an organization", async () => {
    mockPrisma.organization.findMany.mockResolvedValue([orgRow()] as never);
    assetGroupBy.mockResolvedValue([
      { organizationId: ORG_ID, _count: { _all: 7 } },
    ] as never);
    userGroupBy.mockResolvedValue([
      { organizationId: ORG_ID, _count: { _all: 2 } },
    ] as never);
    const contact = {
      userId: "44444444-4444-4444-8444-444444444444",
      email: "owner@acme.test",
      emailVerified: true,
    };
    mockBillingContacts.mockResolvedValue(new Map([[ORG_ID, contact]]));

    const { body } = await parseResponse<ListBody>(
      await listOrgs(listRequest()),
    );

    expect(body.orgs[0]).toEqual({
      id: ORG_ID,
      name: "Acme",
      slug: "acme",
      createdAt: "2026-09-01T08:00:00.000Z",
      status: "active",
      isActive: true,
      suspendedAt: null,
      lockedAt: null,
      entitlements: STORED,
      usage: { assets: 7, users: 2 },
      overLimit: false,
      billingContact: contact,
      legacy: {
        plan: "professional",
        stripeCustomerId: "cus_1",
        stripeSubscriptionId: "sub_1",
        trialEndsAt: null,
      },
    });
  });

  it("returns the last id of a full page as nextCursor", async () => {
    mockPrisma.organization.findMany.mockResolvedValue([
      orgRow({ id: ORG_ID }),
      orgRow({ id: ORG_B }),
      orgRow({ id: ORG_C }),
    ] as never);

    const { body } = await parseResponse<ListBody>(
      await listOrgs(listRequest("?limit=2")),
    );

    expect(body.orgs.map((org) => org.id)).toEqual([ORG_ID, ORG_B]);
    expect(body.nextCursor).toBe(ORG_B);
    expect(mockPrisma.organization.findMany.mock.calls[0][0]).toMatchObject({
      take: 3,
    });
  });

  it("returns a null nextCursor on the last page", async () => {
    mockPrisma.organization.findMany.mockResolvedValue([
      orgRow({ id: ORG_ID }),
      orgRow({ id: ORG_B }),
    ] as never);

    const { body } = await parseResponse<ListBody>(
      await listOrgs(listRequest("?limit=2")),
    );

    expect(body.nextCursor).toBeNull();
  });

  it("continues after the cursor without repeating it", async () => {
    await listOrgs(listRequest(`?cursor=${ORG_B}`));

    expect(mockPrisma.organization.findMany.mock.calls[0][0]).toMatchObject({
      cursor: { id: ORG_B },
      skip: 1,
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
  });

  it("includes organizations created exactly at createdAfter", async () => {
    await listOrgs(listRequest("?createdAfter=2026-09-01T08:00:00.000Z"));

    expect(mockPrisma.organization.findMany.mock.calls[0][0]).toMatchObject({
      where: { createdAt: { gte: new Date("2026-09-01T08:00:00.000Z") } },
    });
  });

  it("accepts a plain date for createdAfter", async () => {
    await listOrgs(listRequest("?createdAfter=2026-09-01"));

    expect(mockPrisma.organization.findMany.mock.calls[0][0]).toMatchObject({
      where: { createdAt: { gte: new Date("2026-09-01T00:00:00.000Z") } },
    });
  });

  it.each([
    ["a zero limit", "?limit=0"],
    ["a limit above 100", "?limit=101"],
    ["a fractional limit", "?limit=1.5"],
    ["a non-numeric limit", "?limit=many"],
    ["an empty limit", "?limit="],
    ["a createdAfter that is not a date", "?createdAfter=yesterday"],
    ["a createdAfter without a date", "?createdAfter="],
    ["a cursor that is not a uuid", "?cursor=not-a-uuid"],
    ["an unknown parameter", "?createAfter=2026-09-01"],
  ])("answers 400 for %s", async (_name, query) => {
    const { status, body } = await parseResponse<ErrorBody>(
      await listOrgs(listRequest(query)),
    );

    expect(status).toBe(400);
    expect(body.code).toBe("validation_failed");
    expect(body.issues?.length).toBeGreaterThan(0);
    expect(mockPrisma.organization.findMany).not.toHaveBeenCalled();
  });

  it("accepts a limit of 1 and of 100", async () => {
    expect((await listOrgs(listRequest("?limit=1"))).status).toBe(200);
    expect((await listOrgs(listRequest("?limit=100"))).status).toBe(200);
  });

  it("runs the usage and contact queries once per request, not per organization", async () => {
    mockPrisma.organization.findMany.mockResolvedValue([
      orgRow({ id: ORG_ID }),
      orgRow({ id: ORG_B }),
      orgRow({ id: ORG_C }),
    ] as never);

    await listOrgs(listRequest());

    expect(assetGroupBy).toHaveBeenCalledTimes(1);
    expect(userGroupBy).toHaveBeenCalledTimes(1);
    expect(mockBillingContacts).toHaveBeenCalledTimes(1);
  });

  it("answers an empty page without usage queries", async () => {
    const { status, body } = await parseResponse<ListBody>(
      await listOrgs(listRequest()),
    );

    expect(status).toBe(200);
    expect(body).toEqual({ orgs: [], nextCursor: null });
    expect(assetGroupBy).not.toHaveBeenCalled();
  });

  it("answers 500 without leaking the error", async () => {
    mockPrisma.organization.findMany.mockRejectedValue(
      new Error("connect ECONNREFUSED postgres://user:secret@db:5432/app"),
    );

    const res = await listOrgs(listRequest());
    const text = await res.text();

    expect(res.status).toBe(500);
    expect(JSON.parse(text)).toEqual({
      error: "Internal server error",
      code: "internal_error",
    });
    expect(text).not.toContain("postgres://");
  });
});

// -- GET /api/internal/orgs/:id ----------------------------------------------

describe("GET /api/internal/orgs/:id", () => {
  const read = (id = ORG_ID) =>
    getOrg(
      createMockRequest(`/api/internal/orgs/${id}`, { headers: authorized }),
      params(id),
    );

  it("returns the organization", async () => {
    const { status, body } = await parseResponse<OrgBody>(await read());

    expect(status).toBe(200);
    expect(body.org).toMatchObject({
      id: ORG_ID,
      status: "active",
      entitlements: STORED,
    });
    expect(mockPrisma.organization.findUnique).toHaveBeenCalledWith({
      where: { id: ORG_ID },
      select: internalOrgSelect,
    });
  });

  it("reports the legacy billing fields until phase 3a", async () => {
    const { body } = await parseResponse<OrgBody>(await read());

    expect(body.org.legacy).toEqual({
      plan: "professional",
      stripeCustomerId: "cus_1",
      stripeSubscriptionId: "sub_1",
      trialEndsAt: null,
    });
  });

  it("reports a locked organization as locked_out", async () => {
    const lockedAt = new Date(NOW.getTime() - DAY_MS);
    givenOrg({ lockedAt });

    const { body } = await parseResponse<OrgBody>(await read());

    expect(body.org.status).toBe("locked_out");
    expect(body.org.lockedAt).toBe(lockedAt.toISOString());
  });

  it("answers 400 for an id that is not a uuid", async () => {
    const { status, body } = await parseResponse<ErrorBody>(
      await read("not-a-uuid"),
    );

    expect(status).toBe(400);
    expect(body.code).toBe("invalid_id");
    expect(mockPrisma.organization.findUnique).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown organization", async () => {
    mockPrisma.organization.findUnique.mockResolvedValue(null);

    const { status, body } = await parseResponse<ErrorBody>(await read());

    expect(status).toBe(404);
    expect(body.code).toBe("org_not_found");
  });

  it("answers 500 without leaking the error", async () => {
    mockPrisma.organization.findUnique.mockRejectedValue(
      new Error("relation organizations does not exist"),
    );

    const res = await read();
    const text = await res.text();

    expect(res.status).toBe(500);
    expect(text).not.toContain("relation");
  });
});

// -- PUT /api/internal/orgs/:id/entitlements ---------------------------------

describe("PUT /api/internal/orgs/:id/entitlements", () => {
  it("stores the entitlements in canonical form and answers with the organization", async () => {
    const { status, body } = await parseResponse<OrgBody>(
      await putEntitlements(putRequest(), params()),
    );

    const stored = {
      features: ["api_keys", "procurement"],
      maxAssets: 500,
      maxUsers: null,
    };
    expect(status).toBe(200);
    expect(mockPrisma.organization.update).toHaveBeenCalledWith({
      where: { id: ORG_ID },
      data: { entitlements: stored },
      select: internalOrgSelect,
    });
    expect(body.org.entitlements).toEqual(stored);
  });

  it("deduplicates features", async () => {
    await putEntitlements(
      putRequest({
        features: ["scim", "api_keys", "scim"],
        maxAssets: null,
        maxUsers: null,
      }),
      params(),
    );

    const data = mockPrisma.organization.update.mock.calls[0][0].data as {
      entitlements: { features: string[] };
    };
    expect(data.entitlements.features).toEqual(["api_keys", "scim"]);
  });

  it("accepts zero and null limits", async () => {
    const res = await putEntitlements(
      putRequest({ features: [], maxAssets: 0, maxUsers: null }),
      params(),
    );
    expect(res.status).toBe(200);
  });

  it("never writes a JSON null", async () => {
    await putEntitlements(putRequest(), params());

    const data = mockPrisma.organization.update.mock.calls[0][0].data as {
      entitlements: unknown;
    };
    expect(data.entitlements).toEqual(expect.any(Object));
    expect(data.entitlements).not.toBeNull();
  });

  it("reports an over-limit organization against the new limits", async () => {
    assetGroupBy.mockResolvedValue([
      { organizationId: ORG_ID, _count: { _all: 11 } },
    ] as never);

    const { body } = await parseResponse<OrgBody>(
      await putEntitlements(
        putRequest({ features: [], maxAssets: 10, maxUsers: null }),
        params(),
      ),
    );

    expect(body.org.overLimit).toBe(true);
  });

  it("writes an audit entry with the actor, the old and the new value", async () => {
    await putEntitlements(putRequest(), params());

    expect(createAuditLog).toHaveBeenCalledTimes(1);
    expect(createAuditLog).toHaveBeenCalledWith({
      userId: null,
      action: "UPDATE",
      entity: "Organization",
      entityId: ORG_ID,
      details: {
        actor: "control-plane",
        before: { entitlements: STORED },
        after: {
          entitlements: {
            features: ["api_keys", "procurement"],
            maxAssets: 500,
            maxUsers: null,
          },
        },
      },
    });
  });

  it("records a missing old value as null in the audit entry", async () => {
    givenOrg({ entitlements: null });

    await putEntitlements(putRequest(), params());

    expect(vi.mocked(createAuditLog).mock.calls[0][0].details?.before).toEqual({
      entitlements: null,
    });
  });

  it.each([
    [
      "an unknown feature",
      { features: ["white_label"], maxAssets: null, maxUsers: null },
    ],
    [
      "an unknown key",
      { features: [], maxAssets: null, maxUsers: null, plan: "pro" },
    ],
    ["a missing limit", { features: [], maxAssets: null }],
    ["a negative limit", { features: [], maxAssets: -1, maxUsers: null }],
    ["a fractional limit", { features: [], maxAssets: 1.5, maxUsers: null }],
    ["a string limit", { features: [], maxAssets: "10", maxUsers: null }],
    [
      "a non-array features value",
      { features: "api_keys", maxAssets: null, maxUsers: null },
    ],
    ["an empty object", {}],
  ])(
    "answers 400 with the issues for %s and writes nothing",
    async (_name, body) => {
      const res = await putEntitlements(putRequest(body), params());
      const parsed = await parseResponse<ErrorBody>(res);

      expect(parsed.status).toBe(400);
      expect(parsed.body.code).toBe("validation_failed");
      expect(parsed.body.issues?.length).toBeGreaterThan(0);
      expect(mockPrisma.organization.update).not.toHaveBeenCalled();
      expect(createAuditLog).not.toHaveBeenCalled();
    },
  );

  it("answers 400 for a body that is not JSON", async () => {
    const req = new NextRequest(
      `http://localhost:3000/api/internal/orgs/${ORG_ID}/entitlements`,
      { method: "PUT", body: "{not json", headers: authorized },
    );

    const { status, body } = await parseResponse<ErrorBody>(
      await putEntitlements(req, params()),
    );

    expect(status).toBe(400);
    expect(body.code).toBe("invalid_json");
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
  });

  it("answers 400 for an id that is not a uuid", async () => {
    const { status, body } = await parseResponse<ErrorBody>(
      await putEntitlements(putRequest(VALID_BODY, "42"), params("42")),
    );

    expect(status).toBe(400);
    expect(body.code).toBe("invalid_id");
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
  });

  it("answers 404 for an unknown organization and writes nothing", async () => {
    mockPrisma.organization.findUnique.mockResolvedValue(null);

    const { status, body } = await parseResponse<ErrorBody>(
      await putEntitlements(putRequest(), params()),
    );

    expect(status).toBe(404);
    expect(body.code).toBe("org_not_found");
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
    expect(createAuditLog).not.toHaveBeenCalled();
  });

  it("works for a locked organization", async () => {
    givenOrg({ lockedAt: NOW });

    const res = await putEntitlements(putRequest(), params());

    expect(res.status).toBe(200);
  });

  it("answers 500 without leaking the error", async () => {
    mockPrisma.organization.update.mockRejectedValue(
      new Error("deadlock detected on table organizations"),
    );

    const res = await putEntitlements(putRequest(), params());
    const text = await res.text();

    expect(res.status).toBe(500);
    expect(text).not.toContain("deadlock");
    expect(createAuditLog).not.toHaveBeenCalled();
  });
});

// -- POST /api/internal/orgs/:id/status --------------------------------------

describe("POST /api/internal/orgs/:id/status", () => {
  it("suspend puts an active organization into read-only", async () => {
    const { status, body } = await parseResponse<OrgBody>(
      await postStatus(statusRequest({ action: "suspend" }), params()),
    );

    expect(status).toBe(200);
    expect(mockPrisma.organization.update).toHaveBeenCalledWith({
      where: { id: ORG_ID },
      data: { suspendedAt: NOW },
      select: internalOrgSelect,
    });
    expect(body.org.status).toBe("read_only");
    expect(body.org.suspendedAt).toBe(NOW.toISOString());
  });

  it("suspend is a no-op for an organization that is already suspended", async () => {
    const suspendedAt = new Date(NOW.getTime() - 5 * DAY_MS);
    givenOrg({ suspendedAt });

    const { body } = await parseResponse<OrgBody>(
      await postStatus(statusRequest({ action: "suspend" }), params()),
    );

    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
    expect(body.org.status).toBe("read_only");
    expect(body.org.suspendedAt).toBe(suspendedAt.toISOString());
  });

  it("suspend does not soften a lock", async () => {
    givenOrg({ lockedAt: new Date(NOW.getTime() - DAY_MS) });

    const { body } = await parseResponse<OrgBody>(
      await postStatus(statusRequest({ action: "suspend" }), params()),
    );

    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
    expect(body.org.status).toBe("locked_out");
  });

  it("lock locks out an active organization", async () => {
    const { body } = await parseResponse<OrgBody>(
      await postStatus(statusRequest({ action: "lock" }), params()),
    );

    expect(mockPrisma.organization.update).toHaveBeenCalledWith({
      where: { id: ORG_ID },
      data: { lockedAt: NOW },
      select: internalOrgSelect,
    });
    expect(body.org.status).toBe("locked_out");
    expect(body.org.lockedAt).toBe(NOW.toISOString());
  });

  it("lock keeps the first lock time", async () => {
    const lockedAt = new Date(NOW.getTime() - 3 * DAY_MS);
    givenOrg({ lockedAt });

    const { body } = await parseResponse<OrgBody>(
      await postStatus(statusRequest({ action: "lock" }), params()),
    );

    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
    expect(body.org.lockedAt).toBe(lockedAt.toISOString());
  });

  it("reactivate clears the lock and the suspension", async () => {
    givenOrg({
      lockedAt: new Date(NOW.getTime() - DAY_MS),
      suspendedAt: new Date(NOW.getTime() - 20 * DAY_MS),
    });

    const { body } = await parseResponse<OrgBody>(
      await postStatus(statusRequest({ action: "reactivate" }), params()),
    );

    expect(mockPrisma.organization.update).toHaveBeenCalledWith({
      where: { id: ORG_ID },
      data: { lockedAt: null, suspendedAt: null },
      select: internalOrgSelect,
    });
    expect(body.org.status).toBe("active");
    expect(body.org.lockedAt).toBeNull();
    expect(body.org.suspendedAt).toBeNull();
  });

  it("reactivate leaves the operator-owned isActive flag alone", async () => {
    givenOrg({ isActive: false, lockedAt: NOW });

    const { body } = await parseResponse<OrgBody>(
      await postStatus(statusRequest({ action: "reactivate" }), params()),
    );

    const data = mockPrisma.organization.update.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("isActive");
    expect(body.org.isActive).toBe(false);
    expect(body.org.status).toBe("locked_out");
  });

  it("reactivate is a no-op for an active organization", async () => {
    const { body } = await parseResponse<OrgBody>(
      await postStatus(statusRequest({ action: "reactivate" }), params()),
    );

    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
    expect(body.org.status).toBe("active");
  });

  it("writes an audit entry with the action and the status before and after", async () => {
    await postStatus(statusRequest({ action: "lock" }), params());

    expect(createAuditLog).toHaveBeenCalledTimes(1);
    expect(createAuditLog).toHaveBeenCalledWith({
      userId: null,
      action: "UPDATE",
      entity: "Organization",
      entityId: ORG_ID,
      details: {
        actor: "control-plane",
        action: "lock",
        before: { status: "active", suspendedAt: null, lockedAt: null },
        after: {
          status: "locked_out",
          suspendedAt: null,
          lockedAt: NOW.toISOString(),
        },
      },
    });
  });

  it("audits a transition that changed nothing", async () => {
    await postStatus(statusRequest({ action: "reactivate" }), params());
    expect(createAuditLog).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["an unknown action", { action: "delete" }],
    ["a missing action", {}],
    ["an extra key", { action: "lock", force: true }],
  ])("answers 400 for %s and writes nothing", async (_name, body) => {
    const res = await postStatus(statusRequest(body), params());
    const parsed = await parseResponse<ErrorBody>(res);

    expect(parsed.status).toBe(400);
    expect(parsed.body.code).toBe("validation_failed");
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
    expect(createAuditLog).not.toHaveBeenCalled();
  });

  it("answers 400 for a body that is not JSON", async () => {
    const req = new NextRequest(
      `http://localhost:3000/api/internal/orgs/${ORG_ID}/status`,
      { method: "POST", body: "lock", headers: authorized },
    );

    const { status, body } = await parseResponse<ErrorBody>(
      await postStatus(req, params()),
    );

    expect(status).toBe(400);
    expect(body.code).toBe("invalid_json");
  });

  it("answers 400 for an id that is not a uuid", async () => {
    const { status, body } = await parseResponse<ErrorBody>(
      await postStatus(statusRequest({ action: "lock" }, "x"), params("x")),
    );

    expect(status).toBe(400);
    expect(body.code).toBe("invalid_id");
  });

  it("answers 404 for an unknown organization and writes nothing", async () => {
    mockPrisma.organization.findUnique.mockResolvedValue(null);

    const { status, body } = await parseResponse<ErrorBody>(
      await postStatus(statusRequest({ action: "lock" }), params()),
    );

    expect(status).toBe(404);
    expect(body.code).toBe("org_not_found");
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
    expect(createAuditLog).not.toHaveBeenCalled();
  });

  it("answers 500 without leaking the error", async () => {
    mockPrisma.organization.update.mockRejectedValue(
      new Error("could not serialize access"),
    );

    const res = await postStatus(statusRequest({ action: "lock" }), params());
    const text = await res.text();

    expect(res.status).toBe(500);
    expect(text).not.toContain("serialize");
  });
});

describe("the effective entitlements behind overLimit", () => {
  it("fall back to NEW_ORG_ENTITLEMENTS for an organization without a stored value", async () => {
    givenOrg({ entitlements: null });
    userGroupBy.mockResolvedValue([
      {
        organizationId: ORG_ID,
        _count: { _all: (TEST_NEW_ORG_ENTITLEMENTS.maxUsers ?? 0) + 1 },
      },
    ] as never);

    const { body } = await parseResponse<OrgBody>(
      await getOrg(
        createMockRequest(`/api/internal/orgs/${ORG_ID}`, {
          headers: authorized,
        }),
        params(),
      ),
    );

    expect(body.org.entitlements).toBeNull();
    expect(body.org.overLimit).toBe(true);
  });
});

describe("after a purge has started", () => {
  const record = () =>
    mockPrisma.organizationPurge.findUnique.mockResolvedValue({
      organizationId: ORG_ID,
    } as never);
  afterEach(() => {
    mockPrisma.organizationPurge.findUnique.mockResolvedValue(null);
  });

  it.each([
    ["status", () => postStatus(statusRequest({ action: "lock" }), params())],
    [
      "status",
      () => postStatus(statusRequest({ action: "reactivate" }), params()),
    ],
    ["entitlements", () => putEntitlements(putRequest(), params())],
  ])("refuses to change the %s and writes nothing", async (_part, call) => {
    record();

    const { status, body } = await parseResponse<ErrorBody>(await call());

    expect(status).toBe(409);
    expect(body.code).toBe("purge_started");
    expect(mockPrisma.organizationPurge.findUnique).toHaveBeenCalledWith(
      expect.objectContaining({ where: { organizationId: ORG_ID } }),
    );
    expect(mockPrisma.organization.update).not.toHaveBeenCalled();
    expect(createAuditLog).not.toHaveBeenCalled();
  });

  it("says so also once the organization is gone", async () => {
    record();
    mockPrisma.organization.findUnique.mockResolvedValue(null);

    const res = await putEntitlements(putRequest(), params());

    expect(res.status).toBe(409);
  });

  it("still shows the organization", async () => {
    record();

    const res = await getOrg(
      createMockRequest(`/api/internal/orgs/${ORG_ID}`, {
        headers: authorized,
      }),
      params(),
    );

    expect(res.status).toBe(200);
  });
});
