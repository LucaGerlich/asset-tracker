import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";
import { stubCloudMode } from "../../../../tests/setup/cloud-mode";

vi.mock("@/lib/prisma");

vi.mock("@/lib/scim", async (importOriginal) => ({
  scimFilterWhere: (await importOriginal<typeof import("@/lib/scim")>())
    .scimFilterWhere,
  // The real 409/403 mapping, so the routes' email rejections are exercised.
  scimEmailRejection: (await importOriginal<typeof import("@/lib/scim")>())
    .scimEmailRejection,
  authenticateScim: vi.fn().mockResolvedValue(null),
  scimHeaders: vi
    .fn()
    .mockReturnValue({ "Content-Type": "application/scim+json" }),
  scimError: vi.fn((detail: string, status: number) => ({
    schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
    detail,
    status,
  })),
  userToScim: vi.fn((user: any, baseUrl: string) => ({
    schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
    id: user.userid,
    userName: user.username || user.email,
    name: { givenName: user.firstname, familyName: user.lastname },
    emails: user.email
      ? [{ value: user.email, primary: true, type: "work" }]
      : [],
    active: user.isActive,
    meta: {
      resourceType: "User",
      created: user.creation_date?.toISOString(),
      lastModified: (user.change_date || user.creation_date)?.toISOString(),
      location: `${baseUrl}/api/scim/v2/Users/${user.userid}`,
    },
  })),
  scimListResponse: vi.fn(
    (resources: any[], total: number, startIndex: number) => ({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:ListResponse"],
      totalResults: total,
      itemsPerPage: resources.length,
      startIndex,
      Resources: resources,
    }),
  ),
}));

vi.mock("@/lib/logger");
vi.mock("@/lib/org-access", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/org-access")>()),
  getOrgAccess: vi.fn(),
}));
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { CREATE: "create", UPDATE: "update", DELETE: "delete" },
  AUDIT_ENTITIES: { USER: "user" },
}));
vi.mock("bcryptjs", () => ({
  default: { hash: vi.fn().mockResolvedValue("hashed-password") },
}));

import {
  GET as listUsers,
  POST as createUser,
} from "@/app/api/scim/v2/Users/route";
import {
  GET as getUser,
  PUT as replaceUser,
  PATCH as patchUser,
  DELETE as deleteUser,
} from "@/app/api/scim/v2/Users/[id]/route";
import prisma from "@/lib/prisma";
import { authenticateScim } from "@/lib/scim";
import { getOrgAccess, type OrgAccess } from "@/lib/org-access";
import { GATED_FEATURES, type GatedFeature } from "@/lib/entitlements-shared";
import type { OrgStatus } from "@/lib/org-suspension";

// The route tests above mock authenticateScim; the suspension tests at the end
// route through the real implementation.
const { authenticateScim: realAuthenticateScim } =
  await vi.importActual<typeof import("@/lib/scim")>("@/lib/scim");

const mockPrisma = vi.mocked(prisma, true);
const mockAuth = vi.mocked(authenticateScim);
const mockOrgAccess = vi.mocked(getOrgAccess);

const mockUser = {
  userid: "user-001",
  username: "jdoe",
  firstname: "John",
  lastname: "Doe",
  email: "jdoe@example.com",
  isActive: true,
  externalId: "ext-001",
  creation_date: new Date("2024-01-01"),
  change_date: null,
};

beforeEach(() => {
  vi.clearAllMocks();
  // The file exercises the hosted behaviour; the tests that need the
  // self-hosted answer unstub the environment themselves.
  stubCloudMode();
  mockPrisma.user.count.mockResolvedValue(0);
  mockPrisma.organization.findUnique.mockResolvedValue(null);
  mockAuth.mockResolvedValue({ organizationId: "org-uuid-001" } as any);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

// ---------------------------------------------------------------------------
// GET /api/scim/v2/Users  (list)
// ---------------------------------------------------------------------------
// Another administrator remains, unless a test says otherwise.
beforeEach(() => {
  vi.mocked(prisma.user.count).mockResolvedValue(1);
});

describe("GET /api/scim/v2/Users", () => {
  it("returns list of users in SCIM format", async () => {
    mockPrisma.user.findMany.mockResolvedValue([mockUser] as any);
    mockPrisma.user.count.mockResolvedValue(1);

    const req = createMockRequest("http://localhost:3000/api/scim/v2/Users");
    const res = await listUsers(req);
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(200);
    expect(body.schemas).toContain(
      "urn:ietf:params:scim:api:messages:2.0:ListResponse",
    );
    expect(body.totalResults).toBe(1);
    expect(body.Resources).toHaveLength(1);
    expect(body.Resources[0].userName).toBe("jdoe");
  });

  it("filters by userName", async () => {
    mockPrisma.user.findMany.mockResolvedValue([mockUser] as any);
    mockPrisma.user.count.mockResolvedValue(1);

    const req = createMockRequest(
      'http://localhost:3000/api/scim/v2/Users?filter=userName eq "jdoe"',
    );
    const res = await listUsers(req);
    const { status } = await parseResponse<any>(res);

    expect(status).toBe(200);
    expect(mockPrisma.user.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ username: "jdoe" }),
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// POST /api/scim/v2/Users  (create)
// ---------------------------------------------------------------------------
describe("POST /api/scim/v2/Users", () => {
  it("creates user and returns 201", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(null);
    mockPrisma.user.create.mockResolvedValue(mockUser as any);

    const req = createMockRequest("http://localhost:3000/api/scim/v2/Users", {
      method: "POST",
      body: {
        schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"],
        userName: "jdoe",
        name: { givenName: "John", familyName: "Doe" },
        emails: [{ value: "jdoe@example.com", primary: true }],
        externalId: "ext-001",
        active: true,
      },
    });
    const res = await createUser(req);
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(201);
    expect(body.userName).toBe("jdoe");
    expect(mockPrisma.user.create).toHaveBeenCalledTimes(1);
  });

  describe("seat limit", () => {
    const create = (active: boolean) =>
      createUser(
        createMockRequest("http://localhost:3000/api/scim/v2/Users", {
          method: "POST",
          body: {
            userName: "jdoe",
            name: { givenName: "John", familyName: "Doe" },
            active,
          },
        }),
      );

    beforeEach(() => {
      mockPrisma.user.findFirst.mockResolvedValue(null);
      mockPrisma.user.create.mockResolvedValue(mockUser as any);
      mockPrisma.organization.findUnique.mockResolvedValue({
        entitlements: { features: [], maxAssets: null, maxUsers: 3 },
      } as any);
    });

    it("refuses an active user when the organization is full", async () => {
      mockPrisma.user.count.mockResolvedValue(3);

      const { status, body } = await parseResponse<any>(await create(true));

      expect(status).toBe(403);
      expect(body.schemas).toContain(
        "urn:ietf:params:scim:api:messages:2.0:Error",
      );
      expect(body.detail).not.toMatch(/plan|upgrade/i);
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
    });

    it("creates an active user below the limit", async () => {
      mockPrisma.user.count.mockResolvedValue(2);

      expect((await create(true)).status).toBe(201);
      expect(mockPrisma.user.count).toHaveBeenCalledWith({
        where: { organizationId: "org-uuid-001", isActive: true },
      });
    });

    it("creates an inactive user without counting a seat", async () => {
      mockPrisma.user.count.mockResolvedValue(3);

      expect((await create(false)).status).toBe(201);
      expect(mockPrisma.user.count).not.toHaveBeenCalled();
    });

    it("refuses a token without an organization in cloud mode", async () => {
      mockAuth.mockResolvedValue({ organizationId: null } as any);

      expect((await create(false)).status).toBe(403);
      expect(mockPrisma.user.create).not.toHaveBeenCalled();
    });
  });

  it("returns 409 when user already exists", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(mockUser as any);

    const req = createMockRequest("http://localhost:3000/api/scim/v2/Users", {
      method: "POST",
      body: {
        userName: "jdoe",
        name: { givenName: "John", familyName: "Doe" },
        emails: [{ value: "jdoe@example.com" }],
      },
    });
    const res = await createUser(req);
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(409);
    expect(body.detail).toBe("User already exists");
  });

  it("returns 400 when userName is missing", async () => {
    const req = createMockRequest("http://localhost:3000/api/scim/v2/Users", {
      method: "POST",
      body: { name: { givenName: "John", familyName: "Doe" } },
    });
    const res = await createUser(req);
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(400);
    expect(body.detail).toBe("userName is required");
  });
});

// ---------------------------------------------------------------------------
// GET /api/scim/v2/Users/:id
// ---------------------------------------------------------------------------
describe("GET /api/scim/v2/Users/:id", () => {
  it("returns a single user", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(mockUser as any);

    const req = createMockRequest(
      "http://localhost:3000/api/scim/v2/Users/user-001",
    );
    const res = await getUser(req, {
      params: Promise.resolve({ id: "user-001" }),
    });
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(200);
    expect(body.id).toBe("user-001");
    expect(body.userName).toBe("jdoe");
  });

  it("returns 404 when user not found", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(null);

    const req = createMockRequest(
      "http://localhost:3000/api/scim/v2/Users/nonexistent",
    );
    const res = await getUser(req, {
      params: Promise.resolve({ id: "nonexistent" }),
    });
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(404);
    expect(body.detail).toBe("User not found");
  });
});

// ---------------------------------------------------------------------------
// PUT /api/scim/v2/Users/:id
// ---------------------------------------------------------------------------
describe("PUT /api/scim/v2/Users/:id", () => {
  it("replaces user data", async () => {
    const updatedUser = {
      ...mockUser,
      firstname: "Jane",
      lastname: "Smith",
    };
    // The org-scoped user lookup; email ownership is an exact raw query.
    mockPrisma.user.findFirst.mockResolvedValueOnce(mockUser as any);
    mockPrisma.user.update.mockResolvedValue(updatedUser as any);

    const req = createMockRequest(
      "http://localhost:3000/api/scim/v2/Users/user-001",
      {
        method: "PUT",
        body: {
          userName: "jdoe",
          name: { givenName: "Jane", familyName: "Smith" },
          emails: [{ value: "jdoe@example.com" }],
          active: true,
        },
      },
    );
    const res = await replaceUser(req, {
      params: Promise.resolve({ id: "user-001" }),
    });
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(200);
    expect(body.name.givenName).toBe("Jane");
    expect(mockPrisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userid: "user-001", organizationId: "org-uuid-001" },
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// PATCH /api/scim/v2/Users/:id
// ---------------------------------------------------------------------------
describe("PATCH /api/scim/v2/Users/:id", () => {
  it("applies Operations array for partial update", async () => {
    const patchedUser = { ...mockUser, isActive: false };
    mockPrisma.user.findFirst.mockResolvedValue(mockUser as any);
    mockPrisma.user.update.mockResolvedValue(patchedUser as any);

    const req = createMockRequest(
      "http://localhost:3000/api/scim/v2/Users/user-001",
      {
        method: "PATCH",
        body: {
          schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"],
          Operations: [{ op: "replace", path: "active", value: false }],
        },
      },
    );
    const res = await patchUser(req, {
      params: Promise.resolve({ id: "user-001" }),
    });
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(200);
    expect(body.active).toBe(false);
    expect(mockPrisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ isActive: false }),
      }),
    );
  });
});

describe("PATCH /api/scim/v2/Users/:id with a malformed body", () => {
  it("accepts a remove operation, which carries no value", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(mockUser as any);
    mockPrisma.user.update.mockResolvedValue(mockUser as any);

    const res = await patchUser(
      new Request("http://localhost:3000/api/scim/v2/Users/user-001", {
        method: "PATCH",
        body: JSON.stringify({
          Operations: [{ op: "remove", path: "externalId" }],
        }),
      }),
      { params: Promise.resolve({ id: "user-001" }) },
    );

    expect(res.status).toBe(200);
  });

  it.each(
    [
      null,
      [],
      { Operations: {} },
      { Operations: [null] },
      { Operations: [{ op: "replace", value: null }] },
      { Operations: [{ op: "replace", value: "x" }] },
      { Operations: [{ op: "replace", path: 1, value: "x" }] },
    ].map((body) => [body]),
  )("answers 400 to %j and writes nothing", async (body) => {
    mockPrisma.user.findFirst.mockResolvedValue(mockUser as any);

    const res = await patchUser(
      new Request("http://localhost:3000/api/scim/v2/Users/user-001", {
        method: "PATCH",
        body: JSON.stringify(body),
      }),
      { params: Promise.resolve({ id: "user-001" }) },
    );

    expect(res.status).toBe(400);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Email ownership (global uniqueness + reserved super-admin addresses)
// ---------------------------------------------------------------------------
describe("SCIM email ownership", () => {
  const usersUrl = "http://localhost:3000/api/scim/v2/Users";
  const userUrl = `${usersUrl}/user-001`;
  const params = { params: Promise.resolve({ id: "user-001" }) };

  /** Exact-match lookups (holder checks and conflict checks) report a count. */
  const matchingUsers = (count: number) =>
    mockPrisma.$queryRaw.mockResolvedValueOnce([{ count }]);

  beforeEach(() => {
    mockPrisma.user.findFirst.mockReset();
    mockPrisma.user.findFirst.mockResolvedValue(null);
    mockPrisma.user.create.mockResolvedValue(mockUser as any);
    mockPrisma.user.update.mockResolvedValue(mockUser as any);
    mockPrisma.$queryRaw.mockReset();
    mockPrisma.$queryRaw.mockResolvedValue([{ count: 0 }]);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("POST returns 409 when another user already holds the email", async () => {
    // The org-scoped duplicate check finds nothing; the platform-wide exact
    // email lookup finds another user.
    matchingUsers(1);

    const res = await createUser(
      createMockRequest(usersUrl, {
        method: "POST",
        body: { userName: "new", emails: [{ value: "Taken@Example.com" }] },
      }),
    );
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(409);
    expect(body.detail).toBe("Email is already in use");
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
  });

  it("POST stores the normalised email", async () => {
    await createUser(
      createMockRequest(usersUrl, {
        method: "POST",
        body: { userName: "new", emails: [{ value: " New@Example.com " }] },
      }),
    );

    expect(mockPrisma.user.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ email: "new@example.com" }),
      }),
    );
  });

  it("POST refuses a reserved super-admin address with 403", async () => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", "root@example.com");

    const res = await createUser(
      createMockRequest(usersUrl, {
        method: "POST",
        body: { userName: "new", emails: [{ value: "Root@Example.com" }] },
      }),
    );
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(403);
    expect(body.detail).toContain("This email address is reserved");
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
  });

  it("POST without an email skips the ownership check", async () => {
    await createUser(
      createMockRequest(usersUrl, {
        method: "POST",
        body: { userName: "new" },
      }),
    );

    // Only the org-scoped duplicate lookup runs.
    expect(mockPrisma.user.findFirst).toHaveBeenCalledTimes(1);
    expect(mockPrisma.user.create).toHaveBeenCalledTimes(1);
  });

  it("PUT returns 409 when another user already holds the email", async () => {
    mockPrisma.user.findFirst.mockResolvedValueOnce(mockUser as any);
    matchingUsers(1);

    const res = await replaceUser(
      createMockRequest(userUrl, {
        method: "PUT",
        body: { userName: "jdoe", emails: [{ value: "taken@example.com" }] },
      }),
      params,
    );
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(409);
    expect(body.detail).toBe("Email is already in use");
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("PUT excludes the user itself and stores the normalised email", async () => {
    mockPrisma.user.findFirst.mockResolvedValueOnce(mockUser as any);

    const res = await replaceUser(
      createMockRequest(userUrl, {
        method: "PUT",
        body: { userName: "jdoe", emails: [{ value: "JDoe@Example.com" }] },
      }),
      params,
    );

    expect(res.status).toBe(200);
    const conflictQuery = mockPrisma.$queryRaw.mock.calls[0][0] as unknown as {
      text: string;
      values: unknown[];
    };
    expect(conflictQuery.text).toContain(`"userid" <> $2::uuid`);
    expect(conflictQuery.values).toEqual(["jdoe@example.com", "user-001"]);
    expect(mockPrisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ email: "jdoe@example.com" }),
      }),
    );
  });

  it("PUT refuses a reserved super-admin address with 403", async () => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", "root@example.com");
    mockPrisma.user.findFirst.mockResolvedValueOnce(mockUser as any);

    const res = await replaceUser(
      createMockRequest(userUrl, {
        method: "PUT",
        body: { userName: "jdoe", emails: [{ value: "root@example.com" }] },
      }),
      params,
    );

    expect(res.status).toBe(403);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("PUT keeps a reserved address on the account that already holds it", async () => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", "root@example.com");
    mockPrisma.user.findFirst.mockResolvedValueOnce(mockUser as any);
    matchingUsers(1); // user-001 already holds root@example.com
    matchingUsers(0); // nobody else does

    const res = await replaceUser(
      createMockRequest(userUrl, {
        method: "PUT",
        body: { userName: "jdoe", emails: [{ value: "Root@Example.com" }] },
      }),
      params,
    );

    expect(res.status).toBe(200);
    expect(mockPrisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ email: "root@example.com" }),
      }),
    );
  });

  it("PATCH returns 409 when another user already holds the email", async () => {
    mockPrisma.user.findFirst.mockResolvedValueOnce(mockUser as any);
    matchingUsers(1);

    const res = await patchUser(
      createMockRequest(userUrl, {
        method: "PATCH",
        body: {
          Operations: [
            {
              op: "replace",
              path: 'emails[type eq "work"].value',
              value: "taken@example.com",
            },
          ],
        },
      }),
      params,
    );
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(409);
    expect(body.detail).toBe("Email is already in use");
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("PATCH refuses a reserved super-admin address delivered as a value object", async () => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", "root@example.com");
    mockPrisma.user.findFirst.mockResolvedValueOnce(mockUser as any);

    const res = await patchUser(
      createMockRequest(userUrl, {
        method: "PATCH",
        body: {
          Operations: [
            {
              op: "replace",
              value: { emails: [{ value: "root@example.com" }] },
            },
          ],
        },
      }),
      params,
    );

    expect(res.status).toBe(403);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("PATCH keeps a reserved address on the account that already holds it", async () => {
    vi.stubEnv("SUPER_ADMIN_EMAILS", "root@example.com");
    mockPrisma.user.findFirst.mockResolvedValueOnce(mockUser as any);
    matchingUsers(1); // user-001 already holds root@example.com
    matchingUsers(0); // nobody else does

    const res = await patchUser(
      createMockRequest(userUrl, {
        method: "PATCH",
        body: {
          Operations: [
            {
              op: "replace",
              value: { emails: [{ value: "root@example.com" }] },
            },
          ],
        },
      }),
      params,
    );

    expect(res.status).toBe(200);
    expect(mockPrisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ email: "root@example.com" }),
      }),
    );
  });

  it("PATCH without an email leaves the ownership check out", async () => {
    mockPrisma.user.findFirst.mockResolvedValueOnce(mockUser as any);

    const res = await patchUser(
      createMockRequest(userUrl, {
        method: "PATCH",
        body: { Operations: [{ op: "replace", path: "active", value: false }] },
      }),
      params,
    );

    expect(res.status).toBe(200);
    expect(mockPrisma.user.findFirst).toHaveBeenCalledTimes(1);
  });
});

// ---------------------------------------------------------------------------
// Reactivation and deactivation through SCIM
// ---------------------------------------------------------------------------
describe("SCIM status changes", () => {
  const inactive = {
    ...mockUser,
    isActive: false,
    accessExpiresAt: new Date("2026-01-01T00:00:00.000Z"),
  };
  const params = { params: Promise.resolve({ id: "user-001" }) };
  const send = (method: "PUT" | "PATCH", body: Record<string, unknown>) =>
    createMockRequest("http://localhost:3000/api/scim/v2/Users/user-001", {
      method,
      body,
    });
  const activate = {
    PUT: () => send("PUT", { userName: "jdoe", active: true }),
    PATCH: () =>
      send("PATCH", {
        Operations: [{ op: "replace", path: "active", value: true }],
      }),
  };
  const deactivate = {
    PUT: () => send("PUT", { userName: "jdoe", active: false }),
    PATCH: () =>
      send("PATCH", {
        Operations: [{ op: "replace", path: "active", value: false }],
      }),
  };
  const handler = { PUT: replaceUser, PATCH: patchUser };

  beforeEach(() => {
    mockPrisma.organization.findUnique.mockResolvedValue({
      maxUsers: -1,
    } as never);
    mockPrisma.user.update.mockResolvedValue(mockUser as never);
  });

  it.each(["PUT", "PATCH"] as const)(
    "%s reactivation clears an access expiry that has passed",
    async (method) => {
      mockPrisma.user.findFirst.mockResolvedValue(inactive as never);

      const res = await handler[method](activate[method](), params);

      expect(res.status).toBe(200);
      expect(mockPrisma.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            isActive: true,
            accessExpiresAt: null,
          }),
        }),
      );
    },
  );

  it.each(["PUT", "PATCH"] as const)(
    "%s reactivation keeps a future access expiry",
    async (method) => {
      mockPrisma.user.findFirst.mockResolvedValue({
        ...inactive,
        accessExpiresAt: new Date(Date.now() + 86_400_000),
      } as never);

      await handler[method](activate[method](), params);

      const data = mockPrisma.user.update.mock.calls[0][0].data as Record<
        string,
        unknown
      >;
      expect(data).not.toHaveProperty("accessExpiresAt");
    },
  );

  it.each(["PUT", "PATCH"] as const)(
    "%s refuses to reactivate an anonymized user with 409",
    async (method) => {
      mockPrisma.user.findFirst.mockResolvedValue({
        ...inactive,
        email: "deleted-1@anonymized.local",
      } as never);

      const res = await handler[method](activate[method](), params);

      expect(res.status).toBe(409);
      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    },
  );

  it.each(["PUT", "PATCH"] as const)(
    "%s deactivation deletes the user's sessions",
    async (method) => {
      mockPrisma.user.findFirst.mockResolvedValue(mockUser as never);

      const res = await handler[method](deactivate[method](), params);

      expect(res.status).toBe(200);
      expect(mockPrisma.sessions.deleteMany).toHaveBeenCalledWith({
        where: { userId: "user-001" },
      });
    },
  );

  it("DELETE deletes the user's sessions", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(mockUser as never);

    await deleteUser(
      createMockRequest("http://localhost:3000/api/scim/v2/Users/user-001", {
        method: "DELETE",
      }),
      params,
    );

    expect(mockPrisma.sessions.deleteMany).toHaveBeenCalledWith({
      where: { userId: "user-001" },
    });
  });

  it("an update that does not deactivate leaves sessions alone", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(mockUser as never);

    await replaceUser(send("PUT", { userName: "jdoe", active: true }), params);

    expect(mockPrisma.sessions.deleteMany).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// DELETE /api/scim/v2/Users/:id
// ---------------------------------------------------------------------------
describe("DELETE /api/scim/v2/Users/:id", () => {
  it("soft-deletes user and returns 204", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(mockUser as any);
    mockPrisma.user.update.mockResolvedValue({
      ...mockUser,
      isActive: false,
    } as any);

    const req = createMockRequest(
      "http://localhost:3000/api/scim/v2/Users/user-001",
      { method: "DELETE" },
    );
    const res = await deleteUser(req, {
      params: Promise.resolve({ id: "user-001" }),
    });

    expect(res.status).toBe(204);
    expect(mockPrisma.user.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { userid: "user-001", organizationId: "org-uuid-001" },
        data: expect.objectContaining({ isActive: false }),
      }),
    );
  });
});

// ---------------------------------------------------------------------------
// Auth failure
// ---------------------------------------------------------------------------
describe("SCIM auth failure", () => {
  it("returns 401 when authenticateScim rejects", async () => {
    const { NextResponse } = await import("next/server");
    const authResponse = NextResponse.json(
      {
        schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
        detail: "Unauthorized",
        status: 401,
      },
      { status: 401 },
    );
    mockAuth.mockResolvedValue(authResponse);

    const req = createMockRequest("http://localhost:3000/api/scim/v2/Users");
    const res = await listUsers(req);

    expect(res.status).toBe(401);
    const { body } = await parseResponse<any>(res);
    expect(body.detail).toBe("Unauthorized");
  });
});

// ---------------------------------------------------------------------------
// Organization status and entitlement (real authenticateScim)
// ---------------------------------------------------------------------------
describe("SCIM org access", () => {
  const authHeaders = { Authorization: "Bearer org-scim-token" };
  const usersUrl = "http://localhost:3000/api/scim/v2/Users";
  const userUrl = `${usersUrl}/user-001`;

  const access = (
    status: OrgStatus = "active",
    features: readonly GatedFeature[] = GATED_FEATURES,
  ): OrgAccess => ({
    status,
    entitlements: { features: [...features], maxAssets: null, maxUsers: null },
  });

  beforeEach(() => {
    mockAuth.mockImplementation(realAuthenticateScim);
    mockPrisma.scimToken.findMany.mockResolvedValue([
      { token: "org-scim-token", organizationId: "org-uuid-001" },
    ] as never);
    mockOrgAccess.mockResolvedValue(access());
    // Earlier tests leave resolved values behind; start from "no such user".
    mockPrisma.user.findFirst.mockResolvedValue(null);
  });

  it("reads the access of the organization the token belongs to, once", async () => {
    mockPrisma.user.findMany.mockResolvedValue([mockUser] as never);
    mockPrisma.user.count.mockResolvedValue(1);

    const res = await listUsers(
      createMockRequest(usersUrl, { headers: authHeaders }),
    );

    expect(res.status).toBe(200);
    expect(mockOrgAccess).toHaveBeenCalledTimes(1);
    expect(mockOrgAccess).toHaveBeenCalledWith("org-uuid-001");
  });

  it("rejects POST with 403 and a SCIM error body when the org is read-only", async () => {
    mockOrgAccess.mockResolvedValue(access("read_only"));

    const res = await createUser(
      createMockRequest(usersUrl, {
        method: "POST",
        headers: authHeaders,
        body: { userName: "jdoe", name: { givenName: "J", familyName: "D" } },
      }),
    );
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(403);
    expect(res.headers.get("content-type")).toBe("application/scim+json");
    expect(body).toEqual({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
      detail: "Organization suspended",
      status: 403,
    });
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
  });

  it("rejects DELETE with 403 when the org is read-only", async () => {
    mockOrgAccess.mockResolvedValue(access("read_only"));

    const res = await deleteUser(
      createMockRequest(userUrl, { method: "DELETE", headers: authHeaders }),
      { params: Promise.resolve({ id: "user-001" }) },
    );

    expect(res.status).toBe(403);
    expect(mockPrisma.user.update).not.toHaveBeenCalled();
  });

  it("allows GET with 200 when the org is read-only", async () => {
    mockOrgAccess.mockResolvedValue(access("read_only"));
    mockPrisma.user.findMany.mockResolvedValue([mockUser] as never);
    mockPrisma.user.count.mockResolvedValue(1);

    const res = await listUsers(
      createMockRequest(usersUrl, { headers: authHeaders }),
    );

    expect(res.status).toBe(200);
  });

  it("rejects GET with 403 when the org is locked out", async () => {
    mockOrgAccess.mockResolvedValue(access("locked_out"));

    const res = await listUsers(
      createMockRequest(usersUrl, { headers: authHeaders }),
    );
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(403);
    expect(body.detail).toBe("Organization suspended");
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
  });

  it("rejects POST with 403 when the org is locked out", async () => {
    mockOrgAccess.mockResolvedValue(access("locked_out"));

    const res = await createUser(
      createMockRequest(usersUrl, {
        method: "POST",
        headers: authHeaders,
        body: { userName: "jdoe" },
      }),
    );

    expect(res.status).toBe(403);
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
  });

  it("rejects GET with 403 when the org has no SCIM entitlement", async () => {
    mockOrgAccess.mockResolvedValue(access("active", ["api_keys"]));

    const res = await listUsers(
      createMockRequest(usersUrl, { headers: authHeaders }),
    );
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(403);
    expect(res.headers.get("content-type")).toBe("application/scim+json");
    expect(body).toEqual({
      schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"],
      detail: "SCIM is not available for your organization",
      status: 403,
    });
    expect(mockPrisma.user.findMany).not.toHaveBeenCalled();
  });

  it("rejects POST and creates nothing when the org has no SCIM entitlement", async () => {
    mockOrgAccess.mockResolvedValue(access("active", []));

    const res = await createUser(
      createMockRequest(usersUrl, {
        method: "POST",
        headers: authHeaders,
        body: { userName: "jdoe" },
      }),
    );

    expect(res.status).toBe(403);
    expect(mockPrisma.user.create).not.toHaveBeenCalled();
  });

  it("applies the same checks to the legacy global token outside cloud mode", async () => {
    vi.unstubAllEnvs();
    mockPrisma.scimToken.findMany.mockResolvedValue([]);
    mockPrisma.system_settings.findUnique.mockResolvedValue({
      settingValue: "org-scim-token",
      isEncrypted: false,
    } as never);
    mockPrisma.organization.findFirst.mockResolvedValue({
      id: "org-legacy",
    } as never);
    mockOrgAccess.mockResolvedValue(access("locked_out"));

    const res = await listUsers(
      createMockRequest(usersUrl, { headers: authHeaders }),
    );

    expect(res.status).toBe(403);
    expect(mockOrgAccess).toHaveBeenCalledWith("org-legacy");
  });

  it("refuses the legacy global token in cloud mode without reading the setting", async () => {
    mockPrisma.scimToken.findMany.mockResolvedValue([]);
    mockPrisma.system_settings.findUnique.mockResolvedValue({
      settingValue: "org-scim-token",
      isEncrypted: false,
    } as never);

    const res = await listUsers(
      createMockRequest(usersUrl, { headers: authHeaders }),
    );
    const { status, body } = await parseResponse<any>(res);

    expect(status).toBe(401);
    expect(body.detail).toBe("Invalid bearer token");
    expect(mockPrisma.system_settings.findUnique).not.toHaveBeenCalled();
    expect(mockPrisma.organization.findFirst).not.toHaveBeenCalled();
    expect(mockOrgAccess).not.toHaveBeenCalled();
  });

  it("still serves a per-organization token in cloud mode", async () => {
    mockPrisma.user.findMany.mockResolvedValue([mockUser] as never);
    mockPrisma.user.count.mockResolvedValue(1);

    const res = await listUsers(
      createMockRequest(usersUrl, { headers: authHeaders }),
    );

    expect(res.status).toBe(200);
    expect(mockOrgAccess).toHaveBeenCalledWith("org-uuid-001");
  });

  it("does not read the organization's access for an invalid token", async () => {
    const res = await listUsers(
      createMockRequest(usersUrl, {
        headers: { Authorization: "Bearer wrong-token" },
      }),
    );

    expect(res.status).toBe(401);
    expect(mockOrgAccess).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Seat limit on reactivation
// ---------------------------------------------------------------------------
describe("SCIM reactivation and the seat limit", () => {
  const inactive = { ...mockUser, isActive: false };
  const send = (method: "PUT" | "PATCH", body: Record<string, unknown>) => {
    const req = createMockRequest(
      "http://localhost:3000/api/scim/v2/Users/user-001",
      {
        method,
        body,
      },
    );
    const ctx = { params: Promise.resolve({ id: "user-001" }) };
    return method === "PUT" ? replaceUser(req, ctx) : patchUser(req, ctx);
  };
  const putBody = { userName: "jdoe", active: true };
  const patchBody = {
    Operations: [{ op: "replace", path: "active", value: true }],
  };

  beforeEach(() => {
    mockPrisma.user.findFirst.mockResolvedValue(inactive as any);
    mockPrisma.user.update.mockResolvedValue({
      ...inactive,
      isActive: true,
    } as any);
    mockPrisma.organization.findUnique.mockResolvedValue({
      entitlements: { features: [], maxAssets: null, maxUsers: 3 },
    } as any);
  });

  it.each([
    ["PUT", putBody],
    ["PATCH", patchBody],
  ] as const)(
    "%s refuses reactivation at the limit with a SCIM error",
    async (method, body) => {
      mockPrisma.user.count.mockResolvedValue(3);

      const { status, body: out } = await parseResponse<any>(
        await send(method, body),
      );

      expect(status).toBe(403);
      expect(out.schemas).toContain(
        "urn:ietf:params:scim:api:messages:2.0:Error",
      );
      expect(mockPrisma.user.update).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["PUT", putBody],
    ["PATCH", patchBody],
  ] as const)(
    "%s allows reactivation below the limit",
    async (method, body) => {
      mockPrisma.user.count.mockResolvedValue(2);

      const { status } = await parseResponse<any>(await send(method, body));

      expect(status).toBe(200);
      expect(mockPrisma.user.update).toHaveBeenCalled();
    },
  );

  it("does not check seats for an already active user", async () => {
    mockPrisma.user.findFirst.mockResolvedValue(mockUser as any);
    mockPrisma.user.update.mockResolvedValue(mockUser as any);

    const { status } = await parseResponse<any>(await send("PATCH", patchBody));

    expect(status).toBe(200);
    expect(mockPrisma.user.count).not.toHaveBeenCalled();
  });
});
