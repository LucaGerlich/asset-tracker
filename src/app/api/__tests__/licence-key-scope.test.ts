import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  createAuditLogWithDiff: vi.fn().mockResolvedValue(undefined),
  toRecord: (row: object) => row,
  AUDIT_ACTIONS: { CREATE: "CREATE", UPDATE: "UPDATE", DELETE: "DELETE" },
  AUDIT_ENTITIES: { LICENCE: "LICENCE" },
}));
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/cache", () => ({
  invalidateCacheByPrefix: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/org-references", () => ({
  findForeignReference: vi.fn().mockResolvedValue(null),
  foreignReferenceError: vi.fn(),
}));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: vi
    .fn()
    .mockResolvedValue({ organization: { id: "org-uuid-001" } }),
  scopeToOrganization: vi.fn(),
}));

import {
  GET as listLicences,
  POST as createLicence,
  PUT as updateLicence,
} from "@/app/api/licence/route";
import prisma from "@/lib/prisma";
import { Prisma } from "@prisma/client";
import { hasEffectivePermission } from "@/lib/api-auth";
import { createAuditLog } from "@/lib/audit-log";
import { triggerWebhook } from "@/lib/webhooks";
import {
  sealLicenceKey,
  hashLicenceKey,
  LICENCE_KEY_UNAVAILABLE,
} from "@/lib/licence-key";
import { SEARCHABLE_FIELDS } from "@/lib/search-fields";

const mockPrisma = vi.mocked(prisma, true);

const uuid = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

const TEST_KEY =
  "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
const OTHER_KEY =
  "fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210";

beforeEach(() => {
  vi.clearAllMocks();
  process.env.ENCRYPTION_KEY = TEST_KEY;
  vi.mocked(hasEffectivePermission).mockResolvedValue(true);
  // Writing to a licence locks its row first.
  mockPrisma.$queryRaw.mockResolvedValue([{}]);
  // The licence holder named in a new licence has to be active.
  mockPrisma.user.findFirst.mockResolvedValue({ isActive: true } as never);
});

const row = (
  storedKey: string | null,
  extra: Record<string, unknown> = {},
) => ({
  licenceid: uuid(10),
  licencekey: storedKey,
  licencekeyHash: null,
  licensedtoemail: "a@b.test",
  seatCount: 1,
  organizationId: "org-uuid-001",
  _count: { seatAssignments: 0 },
  ...extra,
});

describe("GET /api/licence key presentation", () => {
  it("masks the key for a caller without license:edit", async () => {
    vi.mocked(hasEffectivePermission).mockResolvedValue(false);
    const sealed = sealLicenceKey("ABCD-EFGH-1234");
    mockPrisma.licence.findMany.mockResolvedValue([
      row(sealed.licencekey, { licencekeyHash: sealed.licencekeyHash }),
      row("LEGACY-PLAIN-0042"),
    ] as never);

    const res = await listLicences(createMockRequest("/api/licence"));
    const { status, body } =
      await parseResponse<
        { licencekey: string | null; licencekeyHash?: string }[]
      >(res);

    expect(status).toBe(200);
    expect(body.map((r) => r.licencekey)).toEqual(["••••1234", "••••0042"]);
    expect(JSON.stringify(body)).not.toContain("ABCD-EFGH");
    expect(body.every((r) => !("licencekeyHash" in r))).toBe(true);
  });

  it("returns the full key for a caller with license:edit", async () => {
    const sealed = sealLicenceKey("ABCD-EFGH-1234");
    mockPrisma.licence.findMany.mockResolvedValue([
      row(sealed.licencekey),
      row("LEGACY-PLAIN-0042"),
    ] as never);

    const res = await listLicences(createMockRequest("/api/licence"));
    const { body } = await parseResponse<{ licencekey: string | null }[]>(res);

    expect(body.map((r) => r.licencekey)).toEqual([
      "ABCD-EFGH-1234",
      "LEGACY-PLAIN-0042",
    ]);
  });

  it("shows an unreadable key as unavailable instead of failing", async () => {
    const sealed = sealLicenceKey("ABCD-EFGH-1234");
    process.env.ENCRYPTION_KEY = OTHER_KEY;
    mockPrisma.licence.findMany.mockResolvedValue([
      row(sealed.licencekey),
    ] as never);

    const res = await listLicences(createMockRequest("/api/licence"));
    const { status, body } =
      await parseResponse<{ licencekey: string | null }[]>(res);

    expect(status).toBe(200);
    expect(body[0].licencekey).toBe(LICENCE_KEY_UNAVAILABLE);
  });

  it("no longer sorts or searches by the key", async () => {
    mockPrisma.licence.findMany.mockResolvedValue([] as never);
    mockPrisma.licence.count.mockResolvedValue(0 as never);

    await listLicences(
      createMockRequest("/api/licence?page=1&sortBy=licencekey"),
    );

    const args = mockPrisma.licence.findMany.mock.calls[0][0];
    expect(args.orderBy).toEqual([
      { creation_date: "desc" },
      { licenceid: "asc" },
    ]);
    expect(SEARCHABLE_FIELDS.licence.some((f) => f.key === "licencekey")).toBe(
      false,
    );
  });
});

const createBody = {
  licencekey: "ABCD-EFGH-1234",
  licencecategorytypeid: uuid(1),
  manufacturerid: uuid(2),
  supplierid: uuid(3),
  licenceduserid: uuid(4),
};

describe("POST /api/licence sealing", () => {
  it("stores the key encrypted with its hash and keeps it out of audit and webhook", async () => {
    vi.mocked(hasEffectivePermission).mockResolvedValue(false);
    mockPrisma.licence.findFirst.mockResolvedValue(null as never);
    mockPrisma.licence.create.mockImplementation((async ({
      data,
    }: {
      data: Record<string, unknown>;
    }) => ({ licenceid: uuid(11), ...data })) as never);

    const res = await createLicence(
      createMockRequest("/api/licence", { method: "POST", body: createBody }),
    );
    const { status, body } = await parseResponse<{ licencekey: string }>(res);

    expect(status).toBe(201);
    const data = mockPrisma.licence.create.mock.calls[0][0].data as Record<
      string,
      string
    >;
    expect(data.licencekey).not.toContain("ABCD");
    expect(data.licencekeyHash).toBe(hashLicenceKey("ABCD-EFGH-1234"));
    expect(body.licencekey).toBe("••••1234");

    const audit = JSON.stringify(vi.mocked(createAuditLog).mock.calls);
    expect(audit).not.toContain("ABCD");
    expect(audit).not.toContain(data.licencekey);
    const hook = JSON.stringify(vi.mocked(triggerWebhook).mock.calls);
    expect(hook).not.toContain("ABCD-EFGH");
    expect(hook).toContain("••••1234");
  });

  it("answers 409 when a converted or legacy plaintext row already holds the key", async () => {
    mockPrisma.licence.findFirst.mockResolvedValue({
      licenceid: uuid(12),
    } as never);

    const res = await createLicence(
      createMockRequest("/api/licence", { method: "POST", body: createBody }),
    );

    expect(res.status).toBe(409);
    expect(mockPrisma.licence.create).not.toHaveBeenCalled();
    const where = mockPrisma.licence.findFirst.mock.calls[0][0]?.where as {
      OR: Record<string, string>[];
    };
    expect(where.OR).toContainEqual({
      licencekeyHash: hashLicenceKey("ABCD-EFGH-1234"),
    });
    expect(where.OR).toContainEqual({ licencekey: "ABCD-EFGH-1234" });
  });
});

describe("masked and unavailable keys are never stored", () => {
  const MASK_MESSAGE =
    "This looks like a masked licence key. Enter the full key.";

  it.each(["••••1234", "••••", LICENCE_KEY_UNAVAILABLE])(
    "POST refuses %s",
    async (submitted) => {
      const res = await createLicence(
        createMockRequest("/api/licence", {
          method: "POST",
          body: { ...createBody, licencekey: submitted },
        }),
      );
      const { status, body } = await parseResponse<{ error: string }>(res);

      expect(status).toBe(400);
      expect(body.error).toBe(MASK_MESSAGE);
      expect(mockPrisma.licence.create).not.toHaveBeenCalled();
    },
  );

  it.each(["••••1234", LICENCE_KEY_UNAVAILABLE])(
    "PUT refuses %s",
    async (submitted) => {
      mockPrisma.licence.findFirst.mockResolvedValueOnce(row("OLD") as never);

      const res = await updateLicence(
        createMockRequest("/api/licence", {
          method: "PUT",
          body: { licenceid: uuid(10), licencekey: submitted },
        }),
      );
      const { status, body } = await parseResponse<{ error: string }>(res);

      expect(status).toBe(400);
      expect(body.error).toBe(MASK_MESSAGE);
      expect(mockPrisma.licence.update).not.toHaveBeenCalled();
    },
  );

  it("PUT without a key leaves an unreadable stored key untouched", async () => {
    const sealed = sealLicenceKey("ABCD-EFGH-1234");
    process.env.ENCRYPTION_KEY = OTHER_KEY;
    mockPrisma.licence.findFirst.mockResolvedValueOnce(
      row(sealed.licencekey, {
        licencekeyHash: sealed.licencekeyHash,
      }) as never,
    );
    mockPrisma.licence.update.mockImplementation((async ({
      data,
    }: {
      data: Record<string, unknown>;
    }) => ({ ...row(sealed.licencekey), ...data })) as never);

    const res = await updateLicence(
      createMockRequest("/api/licence", {
        method: "PUT",
        body: { licenceid: uuid(10), notes: "n" },
      }),
    );

    expect(res.status).toBe(200);
    const data = mockPrisma.licence.update.mock.calls[0][0].data;
    expect(data).not.toHaveProperty("licencekey");
    expect(data).not.toHaveProperty("licencekeyHash");
  });
});

describe("PUT /api/licence sealing", () => {
  const putBody = { licenceid: uuid(10), licencekey: "NEW-KEY-5678" };

  it("refuses a key another licence already holds", async () => {
    mockPrisma.licence.findFirst
      .mockResolvedValueOnce(row("LEGACY-PLAIN-0042") as never)
      .mockResolvedValueOnce({ licenceid: uuid(99) } as never);

    const res = await updateLicence(
      createMockRequest("/api/licence", { method: "PUT", body: putBody }),
    );

    expect(res.status).toBe(409);
    expect(mockPrisma.licence.update).not.toHaveBeenCalled();
    const where = mockPrisma.licence.findFirst.mock.calls[1][0]?.where as {
      NOT: { licenceid: string };
    };
    expect(where.NOT).toEqual({ licenceid: uuid(10) });
  });

  it("seals a changed key and leaves it alone when not sent", async () => {
    mockPrisma.licence.findFirst
      .mockResolvedValueOnce(row("OLD") as never)
      .mockResolvedValueOnce(null as never);
    mockPrisma.licence.update.mockImplementation((async ({
      data,
    }: {
      data: Record<string, unknown>;
    }) => ({ ...row("x"), ...data })) as never);

    await updateLicence(
      createMockRequest("/api/licence", { method: "PUT", body: putBody }),
    );
    const sealedData = mockPrisma.licence.update.mock.calls[0][0]
      .data as Record<string, string>;
    expect(sealedData.licencekey).not.toContain("NEW-KEY");
    expect(sealedData.licencekeyHash).toBe(hashLicenceKey("NEW-KEY-5678"));

    mockPrisma.licence.findFirst.mockResolvedValueOnce(row("OLD") as never);
    await updateLicence(
      createMockRequest("/api/licence", {
        method: "PUT",
        body: { licenceid: uuid(10), notes: "n" },
      }),
    );
    const untouched = mockPrisma.licence.update.mock.calls[1][0].data;
    expect(untouched).not.toHaveProperty("licencekey");
    expect(untouched).not.toHaveProperty("licencekeyHash");
  });
});

describe("POST /api/licence duplicate key", () => {
  it("answers 409 with a clear message when the key exists in the same organization", async () => {
    mockPrisma.licence.create.mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "test",
      }),
    );

    const res = await createLicence(
      createMockRequest("/api/licence", {
        method: "POST",
        body: {
          licencekey: "ABCD-1234",
          licencecategorytypeid: uuid(1),
          manufacturerid: uuid(2),
          supplierid: uuid(3),
        },
      }),
    );
    const { status, body } = await parseResponse<{ error: string }>(res);

    expect(status).toBe(409);
    expect(body.error).toBe(
      "A licence with this key already exists in your organization",
    );
  });
});
