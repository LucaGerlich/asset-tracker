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
};

beforeEach(() => {
  vi.clearAllMocks();
  mockPrisma.user.count.mockResolvedValue(0);
});

describe("directory sync logs in the export", () => {
  it("searches the own organization by name, older logs by address only", async () => {
    await collectPersonalData(subject);

    expect(
      mockPrisma.ldapSyncLog.findMany.mock.calls.map((call) => call[0]?.where),
    ).toEqual([{ organizationId: "org-1" }, { organizationId: null }]);
  });

  it("lists only the lines that name the person", async () => {
    mockPrisma.ldapSyncLog.findMany
      .mockResolvedValueOnce([] as never)
      .mockResolvedValueOnce([
        {
          id: "log-1",
          errors: [
            "Entry cn=Otto Brennwasser,dc=other: username is already in use",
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
    ).toEqual(["Entry cn=x: otto@example.com is already in use"]);
  });
});
