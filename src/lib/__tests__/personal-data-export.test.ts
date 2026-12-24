import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/prisma");

import prisma from "@/lib/prisma";
import { collectPersonalData } from "@/lib/personal-data-export";

const mockPrisma = vi.mocked(prisma, true);

const subject = {
  userId: "user-1",
  organizationId: "org-1",
  email: "otto@example.com",
  firstname: "Otto",
  lastname: "Brennwasser",
  username: "obrenn",
};

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.user.count.mockResolvedValue(0);
  mockPrisma.$queryRawUnsafe.mockResolvedValue([]);
});

describe("directory sync logs in the export", () => {
  it("reads the logs of the own organization only", async () => {
    mockPrisma.$queryRawUnsafe.mockResolvedValue([{ id: "log-1" }]);

    await collectPersonalData(subject);

    expect(
      mockPrisma.ldapSyncLog.findMany.mock.calls.map((call) => call[0]?.where),
    ).toEqual([
      { AND: [{ organizationId: "org-1" }, { id: { in: ["log-1"] } }] },
    ]);
  });

  it("lists only the lines that name the person", async () => {
    mockPrisma.$queryRawUnsafe.mockResolvedValue([{ id: "log-1" }]);
    mockPrisma.ldapSyncLog.findMany.mockResolvedValueOnce([
      {
        id: "log-1",
        errors: [
          "User obrenn: kept",
          "Entry cn=x: otto@example.com is already in use",
          "Entry cn=Ida Sonnenkalb,dc=other: missing username attribute",
        ],
      },
    ] as never);

    const { mentions } = (await collectPersonalData(subject)) as {
      mentions: { in: string; text: { errors: string[] } }[];
    };

    expect(
      mentions.find((m) => m.in === "directorySyncLogs")?.text.errors,
    ).toEqual([
      "User obrenn: kept",
      "Entry cn=x: otto@example.com is already in use",
    ]);
  });
});

describe("what never leaves in an export", () => {
  it("lists no mail body, neither of own mails nor as a mention", async () => {
    mockPrisma.notification_queue.findMany
      .mockResolvedValueOnce([
        { id: "m-1", userId: "user-1", subject: "Hi", body: "secret-link-1" },
      ] as never)
      .mockResolvedValueOnce([
        { id: "m-2", subject: "About Otto Brennwasser", body: "secret-link-2" },
      ] as never);

    const result = JSON.stringify(await collectPersonalData(subject));

    expect(result).toContain("About Otto Brennwasser");
    expect(result).not.toContain("secret-link");
    expect(
      mockPrisma.notification_queue.findMany.mock.calls[1][0]?.select,
    ).not.toHaveProperty("body");
  });

  it("leaves links and keys out of audit details", async () => {
    mockPrisma.audit_logs.findMany.mockResolvedValueOnce([
      {
        id: "a-1",
        userId: "user-1",
        details: JSON.stringify({
          name: "Chat",
          url: "https://hooks.example.com/T0/secret-link",
          changes: { licencekey: { from: "K-1", to: "K-2" } },
        }),
      },
    ] as never);

    const result = JSON.stringify(await collectPersonalData(subject));

    expect(result).toContain("Chat");
    expect(result).not.toContain("secret-link");
    expect(result).not.toContain("K-2");
  });
});
