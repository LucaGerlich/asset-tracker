import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  createMockRequest,
  parseResponse,
} from "../../../../tests/setup/test-helpers";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");

import { GET } from "@/app/api/notifications/route";
import { PATCH } from "@/app/api/notifications/[id]/route";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);
const params = (id: string) => ({ params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("GET /api/notifications", () => {
  it("counts unread by readAt, not by email status", async () => {
    mockPrisma.notification_queue.count.mockResolvedValue(3);
    mockPrisma.notification_queue.findMany.mockResolvedValue([] as never);

    await GET(createMockRequest("/api/notifications"));

    const unreadWhere = mockPrisma.notification_queue.count.mock.calls[0][0]
      ?.where as Record<string, unknown>;
    expect(unreadWhere).toEqual({ userId: "admin-uuid-001", readAt: null });
  });

  it("filters the unread list by readAt", async () => {
    mockPrisma.notification_queue.findMany.mockResolvedValue([] as never);

    await GET(createMockRequest("/api/notifications?unread=true"));

    const where = mockPrisma.notification_queue.findMany.mock.calls[0][0]
      ?.where as Record<string, unknown>;
    expect(where.readAt).toBeNull();
    expect(where.status).toBeUndefined();
  });
});

describe("PATCH /api/notifications/[id]", () => {
  beforeEach(() => {
    mockPrisma.notification_queue.findFirst.mockResolvedValue({
      id: "n1",
    } as never);
    mockPrisma.notification_queue.update.mockResolvedValue({} as never);
  });

  it("marks read by setting readAt and never touches status", async () => {
    const res = await PATCH(
      createMockRequest("/api/notifications/n1", {
        method: "PATCH",
        body: { status: "sent" },
      }),
      params("n1"),
    );

    expect(res.status).toBe(200);
    const data = mockPrisma.notification_queue.update.mock.calls[0][0]
      .data as Record<string, unknown>;
    expect(data.readAt).toBeInstanceOf(Date);
    expect(data).not.toHaveProperty("status");
    expect(data).not.toHaveProperty("sentAt");
  });

  it("marks unread again with read: false", async () => {
    await PATCH(
      createMockRequest("/api/notifications/n1", {
        method: "PATCH",
        body: { read: false },
      }),
      params("n1"),
    );

    const data = mockPrisma.notification_queue.update.mock.calls[0][0]
      .data as Record<string, unknown>;
    expect(data).toEqual({ readAt: null });
  });

  it("rejects a non-boolean read value", async () => {
    const res = await PATCH(
      createMockRequest("/api/notifications/n1", {
        method: "PATCH",
        body: { read: "yes" },
      }),
      params("n1"),
    );

    const { status } = await parseResponse(res);
    expect(status).toBe(400);
    expect(mockPrisma.notification_queue.update).not.toHaveBeenCalled();
  });

  it("does not touch another user's notification", async () => {
    mockPrisma.notification_queue.findFirst.mockResolvedValue(null);

    const res = await PATCH(
      createMockRequest("/api/notifications/n9", {
        method: "PATCH",
        body: {},
      }),
      params("n9"),
    );

    expect(res.status).toBe(404);
    const where = mockPrisma.notification_queue.findFirst.mock.calls[0][0]
      ?.where as Record<string, unknown>;
    expect(where.userId).toBe("admin-uuid-001");
    expect(mockPrisma.notification_queue.update).not.toHaveBeenCalled();
  });
});
