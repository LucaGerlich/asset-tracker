import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");

import { runNotificationChecks } from "@/lib/notifications";
import prisma from "@/lib/prisma";

const db = vi.mocked(prisma, true);

beforeEach(() => {
  vi.clearAllMocks();
});

/** Two runs at once would both find a reminder not yet queued. */
describe("overlapping notification runs", () => {
  it("checks while it holds the lock", async () => {
    db.$queryRaw.mockResolvedValue([{ locked: true }]);

    await runNotificationChecks();

    expect(db.licence.findMany).toHaveBeenCalled();
  });

  it("leaves the checks to the run that holds the lock", async () => {
    db.$queryRaw.mockResolvedValue([{ locked: false }]);

    await expect(runNotificationChecks()).resolves.toEqual({
      licenses: 0,
      maintenance: 0,
      lowStock: 0,
      warranties: 0,
    });
    expect(db.licence.findMany).not.toHaveBeenCalled();
  });
});
