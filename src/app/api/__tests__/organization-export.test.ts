import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real api-auth guards run here (session + organization status): the point
// is that a locked or read-only organization's admin still gets the export.
vi.mock("next/headers", () => ({ headers: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: { api: { getSession: vi.fn() } } }));
vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/api-keys", () => ({ validateApiKey: vi.fn() }));
vi.mock("@/lib/audit-log", async (original) => ({
  ...(await original<typeof import("@/lib/audit-log")>()),
  createAuditLog: vi.fn(),
}));
vi.mock("@/lib/rate-limit", async (original) => ({
  ...(await original<typeof import("@/lib/rate-limit")>()),
  checkRateLimit: vi.fn(),
}));
vi.mock("@/lib/organization-export/data", () => ({
  buildDataExport: vi.fn(),
}));
vi.mock("@/lib/organization-export/summary", () => ({
  summarizeExport: vi.fn(),
}));
vi.mock("@/lib/organization-export/files", () => ({ streamFilePart: vi.fn() }));
vi.mock("@/lib/organization-export/uploads", async (original) => ({
  ...(await original<typeof import("@/lib/organization-export/uploads")>()),
  listOrganizationUploads: vi.fn(),
}));

import { GET as list } from "@/app/api/organization-export/route";
import {
  GET as download,
  maxDuration,
} from "@/app/api/organization-export/download/route";
import { validateApiKey } from "@/lib/api-keys";
import { createAuditLog } from "@/lib/audit-log";
import { BusyError } from "@/lib/errors";
import { auth } from "@/lib/auth";
import { buildDataExport } from "@/lib/organization-export/data";
import { streamFilePart } from "@/lib/organization-export/files";
import { summarizeExport } from "@/lib/organization-export/summary";
import {
  listOrganizationUploads,
  uploadKey,
} from "@/lib/organization-export/uploads";
import prisma from "@/lib/prisma";
import { checkRateLimit } from "@/lib/rate-limit";
import { headers } from "next/headers";

const mockPrisma = vi.mocked(prisma, true);
const mockAuth = vi.mocked(auth, true);
const DAY_MS = 24 * 60 * 60 * 1000;
const APP = "https://app.example.com/api/organization-export";

interface Actor {
  isadmin?: boolean;
  organizationId?: string | null;
  lockedAt?: Date;
  suspendedAt?: Date;
}

function signIn({
  isadmin = true,
  organizationId = "org-1",
  lockedAt = null,
  suspendedAt = null,
}: Actor = {}) {
  mockAuth.api.getSession.mockResolvedValue({
    user: { id: "user-1" },
  } as never);
  mockPrisma.user.findUnique.mockResolvedValue({
    userid: "user-1",
    firstname: "Jane",
    lastname: "Doe",
    isadmin,
    organizationId,
    isActive: true,
    organization: organizationId && {
      isActive: true,
      suspendedAt,
      lockedAt,
      entitlements: null,
    },
  } as never);
}

function request(path: string, init: Record<string, string> = {}) {
  return new Request(`${APP}${path}`, { headers: init });
}

const uploadedAt = new Date("2026-05-01T10:00:00.000Z");
const ATTACHMENT = "00000000-0000-4000-8000-000000000001";
const upload = {
  attachmentId: ATTACHMENT,
  uploadedAt,
  key: uploadKey(uploadedAt, ATTACHMENT),
};
const filesQuery = `?part=files&number=2&after=&until=${upload.key}`;

const ROUTES = [
  ["the list", (init?: Record<string, string>) => list(request("", init))],
  [
    "the data",
    (init?: Record<string, string>) =>
      download(request("/download?part=data", init)),
  ],
  [
    "a file part",
    (init?: Record<string, string>) =>
      download(request(`/download${filesQuery}`, init)),
  ],
] as const;

function expectNothingRead() {
  expect(summarizeExport).not.toHaveBeenCalled();
  expect(buildDataExport).not.toHaveBeenCalled();
  expect(listOrganizationUploads).not.toHaveBeenCalled();
  expect(streamFilePart).not.toHaveBeenCalled();
  expect(createAuditLog).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv("DEMO_MODE", "");
  vi.mocked(headers).mockResolvedValue(new Headers() as never);
  signIn();
  vi.mocked(checkRateLimit).mockResolvedValue({
    success: true,
    remaining: 1,
    resetTime: Date.now() + 1000,
    total: 10,
  });
  vi.mocked(summarizeExport).mockResolvedValue({ data: { rows: 3 } } as never);
  vi.mocked(buildDataExport).mockResolvedValue({
    zip: Buffer.from("zip-bytes"),
    rows: 3,
    slug: "acme",
  });
  vi.mocked(listOrganizationUploads).mockResolvedValue([upload] as never);
  vi.mocked(streamFilePart).mockReturnValue(new Blob(["files"]).stream());
  mockPrisma.organization.findUnique.mockResolvedValue({
    slug: "acme",
  } as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(ROUTES)("who may fetch %s", (_, call) => {
  it.each([
    [
      "without a session",
      () => mockAuth.api.getSession.mockResolvedValue(null),
      401,
      "unauthorized",
    ],
    ["as a normal user", () => signIn({ isadmin: false }), 403, "not_admin"],
    [
      "without an organization",
      () => signIn({ organizationId: null }),
      403,
      "organization_required",
    ],
  ])("refuses a caller %s", async (_name, arrange, status, code) => {
    arrange();

    const response = await call();

    expect(response.status).toBe(status);
    expect((await response.json()).code).toBe(code);
    expectNothingRead();
  });

  it("refuses an API key, also an admin's", async () => {
    vi.mocked(headers).mockResolvedValue(
      new Headers({ authorization: "Bearer at_live_x" }) as never,
    );
    vi.mocked(validateApiKey).mockResolvedValue({
      id: "key-1",
      scopes: [],
      user: {
        userid: "user-1",
        isadmin: true,
        isActive: true,
        organizationId: "org-1",
        organization: {
          isActive: true,
          suspendedAt: null,
          lockedAt: new Date(),
          entitlements: null,
        },
      },
    } as never);

    const response = await call();

    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("api_key_scope");
    expectNothingRead();
  });

  it("refuses in demo mode", async () => {
    vi.stubEnv("DEMO_MODE", "true");

    const response = await call();

    expect(response.status).toBe(403);
    expectNothingRead();
  });

  it("refuses a request another site started", async () => {
    const response = await call({ "sec-fetch-site": "cross-site" });

    expect(response.status).toBe(403);
    expect((await response.json()).code).toBe("bad_origin");
    expectNothingRead();
  });

  it.each([
    ["read-only", { suspendedAt: new Date(Date.now() - DAY_MS) }],
    ["locked", { lockedAt: new Date(Date.now() - DAY_MS) }],
  ])("lets the admin of a %s organization through", async (_name, actor) => {
    signIn(actor);

    const response = await call({ "sec-fetch-site": "same-origin" });

    expect(response.status).toBe(200);
  });
});

describe("the export list", () => {
  it("is the summary of the caller's organization", async () => {
    const response = await list(request(""));

    expect(summarizeExport).toHaveBeenCalledWith("org-1");
    expect(await response.json()).toEqual({ data: { rows: 3 } });
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("answers a failure with a plain 500", async () => {
    vi.mocked(summarizeExport).mockRejectedValue(new Error("boom"));

    const response = await list(request(""));

    expect(response.status).toBe(500);
    expect((await response.json()).code).toBe("internal_error");
  });
});

describe("a download", () => {
  it("may run long enough for a large part", () => {
    expect(maxDuration).toBe(300);
  });

  it("sends the data as a named ZIP and records it", async () => {
    const response = await download(request("/download?part=data"));

    expect(buildDataExport).toHaveBeenCalledWith("org-1");
    expect(await response.text()).toBe("zip-bytes");
    expect(response.headers.get("content-type")).toBe("application/zip");
    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; filename="acme-data-\d{4}-\d{2}-\d{2}\.zip"$/,
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(createAuditLog).toHaveBeenCalledWith({
      userId: "user-1",
      action: "EXPORT",
      entity: "Organization",
      entityId: "org-1",
      details: { part: "data", rows: 3 },
    });
  });

  it("is a clean 500 when the data cannot be built", async () => {
    vi.mocked(buildDataExport).mockRejectedValue(new Error("boom"));

    const response = await download(request("/download?part=data"));

    expect(response.status).toBe(500);
    expect(response.headers.get("content-disposition")).toBeNull();
    expect(createAuditLog).not.toHaveBeenCalled();
  });

  it("asks to wait while another export is being prepared", async () => {
    vi.mocked(buildDataExport).mockRejectedValue(new BusyError("Wait"));

    const response = await download(request("/download?part=data"));

    expect(response.status).toBe(429);
    expect(await response.json()).toEqual({ error: "Wait", code: "busy" });
  });

  it("is closed once the organization is being deleted", async () => {
    const started = { organizationId: "org-1" } as never;
    mockPrisma.organizationPurge.findUnique
      .mockResolvedValueOnce(started)
      .mockResolvedValueOnce(started)
      .mockResolvedValueOnce(started);

    for (const response of [
      await list(request("")),
      await download(request("/download?part=data")),
      await download(request(`/download${filesQuery}`)),
    ]) {
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ code: "purge_started" });
    }
    expect(buildDataExport).not.toHaveBeenCalled();
    expect(streamFilePart).not.toHaveBeenCalled();
  });

  it("keeps a strange slug out of the file name", async () => {
    mockPrisma.organization.findUnique.mockResolvedValue({
      slug: 'a"b\r\n../c',
    } as never);

    const response = await download(request(`/download${filesQuery}`));

    expect(response.headers.get("content-disposition")).toMatch(
      /^attachment; filename="a-b-c-files-2-\d{4}-\d{2}-\d{2}\.zip"$/,
    );
  });

  it("streams the files of the range and records the start and the end", async () => {
    const response = await download(request(`/download${filesQuery}`));

    const [part] = vi.mocked(streamFilePart).mock.calls[0];
    expect(listOrganizationUploads).toHaveBeenCalledWith("org-1");
    expect(part.organizationId).toBe("org-1");
    expect(part.range).toEqual({ after: "", until: upload.key });
    expect(part.uploads).toEqual([upload]);
    expect(await response.text()).toBe("files");
    const details = () =>
      vi.mocked(createAuditLog).mock.calls.map(([entry]) => entry.details);
    const range = { part: "files", after: "", until: upload.key };
    expect(details()).toEqual([{ ...range, requested: 1 }]);

    await part.onPacked({ files: 1, missing: 0 });

    expect(details()[1]).toEqual({
      ...range,
      completed: true,
      files: 1,
      missing: 0,
    });
  });

  it.each([
    "",
    "?part=everything",
    "?part=files",
    "?part=files&number=1&until=yesterday",
    "?part=files&number=1&after=x&until=2026-05-01T10:00:00.000Z_00000000-0000-4000-8000-000000000001",
  ])("refuses the query %j", async (query) => {
    const response = await download(request(`/download${query}`));

    expect(response.status).toBe(400);
    expectNothingRead();
  });

  it.each([
    ["/download?part=data", "organization-export:data:org-1", 10],
    [`/download${filesQuery}`, "organization-export:files:org-1", 200],
  ])("limits %s per organization and hour", async (path, key, maxRequests) => {
    vi.mocked(checkRateLimit).mockResolvedValue({
      success: false,
      remaining: 0,
      resetTime: Date.now() + 60_000,
      total: maxRequests,
    });

    const response = await download(request(path));

    expect(response.status).toBe(429);
    expect(checkRateLimit).toHaveBeenCalledWith(
      key,
      expect.objectContaining({ maxRequests, windowMs: 3_600_000 }),
    );
    expectNothingRead();
  });
});
