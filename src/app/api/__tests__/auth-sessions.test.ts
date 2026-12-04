import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", () => ({
  createAuditLog: vi.fn().mockResolvedValue(undefined),
  AUDIT_ACTIONS: { DELETE: "DELETE" },
  AUDIT_ENTITIES: { USER: "USER" },
}));
vi.mock("@/lib/current-session", () => ({
  getCurrentSessionId: vi.fn(),
}));

import { createMockRequest } from "../../../../tests/setup/test-helpers";
import { GET } from "@/app/api/auth/sessions/route";
import { POST } from "@/app/api/auth/sessions/revoke-all/route";
import prisma from "@/lib/prisma";
import { requireApiAuth } from "@/lib/api-auth";
import { getCurrentSessionId } from "@/lib/current-session";

const mockPrisma = vi.mocked(prisma, true);

const USER_ID = "user-uuid-001";
const MINE = "session-mine";
const OTHER = "session-other";

const row = (id: string, isCurrent: boolean) => ({
  id,
  ipAddress: null,
  userAgent: null,
  deviceName: null,
  lastActive: new Date(),
  createdAt: new Date(),
  isCurrent,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(requireApiAuth).mockResolvedValue({
    id: USER_ID,
    isAdmin: false,
    organizationId: "org-1",
  } as never);
  vi.mocked(getCurrentSessionId).mockResolvedValue(MINE);
  mockPrisma.sessions.deleteMany.mockResolvedValue({ count: 1 });
});

describe("GET /api/auth/sessions", () => {
  it("marks only the caller's own session as current and ignores the stored flag", async () => {
    // The stored flag is stale: it says the other session is the current one.
    mockPrisma.sessions.findMany.mockResolvedValue([
      row(OTHER, true),
      row(MINE, false),
    ] as never);

    const res = await GET();
    const body = (await res.json()) as {
      sessions: Array<{ id: string; isCurrent: boolean }>;
    };

    expect(res.status).toBe(200);
    expect(body.sessions.map((s) => [s.id, s.isCurrent])).toEqual([
      [OTHER, false],
      [MINE, true],
    ]);
  });

  it("marks no session as current when the request has no session", async () => {
    vi.mocked(getCurrentSessionId).mockResolvedValue(null);
    mockPrisma.sessions.findMany.mockResolvedValue([
      row(OTHER, true),
      row(MINE, true),
    ] as never);

    const res = await GET();
    const body = (await res.json()) as {
      sessions: Array<{ isCurrent: boolean }>;
    };

    expect(body.sessions.every((s) => !s.isCurrent)).toBe(true);
  });
});

describe("POST /api/auth/sessions/revoke-all", () => {
  it("keeps the caller's own session and ignores a foreign id in the body", async () => {
    const res = await POST(
      createMockRequest("/api/auth/sessions/revoke-all", {
        method: "POST",
        body: { currentSessionId: OTHER },
      }),
    );

    expect(res.status).toBe(200);
    expect(mockPrisma.sessions.deleteMany).toHaveBeenCalledWith({
      where: { userId: USER_ID, id: { not: MINE } },
    });
  });

  it("works without a body", async () => {
    const res = await POST();

    expect(res.status).toBe(200);
    expect(mockPrisma.sessions.deleteMany).toHaveBeenCalledWith({
      where: { userId: USER_ID, id: { not: MINE } },
    });
  });

  it("refuses when the caller has no session of their own", async () => {
    vi.mocked(getCurrentSessionId).mockResolvedValue(null);

    const res = await POST();

    expect(res.status).toBe(400);
    expect(mockPrisma.sessions.deleteMany).not.toHaveBeenCalled();
  });
});

describe("user settings page", () => {
  it("renders the session section only for the user's own page", () => {
    const source = readFileSync(
      resolve(__dirname, "../../user/[id]/settings/page.tsx"),
      "utf8",
    );
    const guarded =
      /\{isViewingSelf && \(\s*<div[^>]*>\s*<SessionManagement \/>/;

    expect(source).toMatch(guarded);
    expect(source.match(/<SessionManagement/g)).toHaveLength(1);
  });
});
