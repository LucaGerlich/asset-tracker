import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/email", () => ({ queueEmail: vi.fn() }));
vi.mock("@/lib/org-access", () => ({
  getCachedOrgAccess: async () => ({
    status: "active",
    entitlements: {
      features: ["workflow_automation"],
      maxAssets: null,
      maxUsers: null,
    },
  }),
}));

import prisma from "@/lib/prisma";
import { queueEmail } from "@/lib/email";
import { processWorkflowTrigger } from "@/lib/workflow-engine";

const mockPrisma = vi.mocked(prisma, true);
const mockQueueEmail = vi.mocked(queueEmail);

const ORG = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const occurrence = {
  field: "assetId",
  id: "11111111-1111-4111-8111-111111111111",
  dueKey: "2027-01-02",
} as const;

const mail = (subject: string) => ({
  type: "send_email",
  config: { to: "a@example.com", subject, body: "B" },
});

const run = () =>
  processWorkflowTrigger("warranty_expiring", {}, ORG, undefined, occurrence);

/** The table's unique key, as far as the engine relies on it. */
const marks = new Set<string>();
const keyOf = (m: Record<string, unknown>) =>
  [m.ruleId, m.actionKey, m.recordId, m.dueKey].join("|");

function givenActions(...actions: unknown[]) {
  mockPrisma.automationRule.findMany.mockResolvedValue([
    {
      id: "rule-1",
      name: "R",
      conditions: "[]",
      actions: JSON.stringify(actions),
    },
  ] as never);
}

beforeEach(() => {
  vi.clearAllMocks();
  marks.clear();
  mockPrisma.automationActionMark.createMany.mockImplementation((async ({
    data,
  }: {
    data: Record<string, unknown>[];
  }) => {
    const key = keyOf(data[0]);
    if (marks.has(key)) return { count: 0 };
    marks.add(key);
    return { count: 1 };
  }) as never);
  mockPrisma.automationActionMark.deleteMany.mockImplementation((async ({
    where,
  }: {
    where: Record<string, unknown>;
  }) => ({ count: Number(marks.delete(keyOf(where))) })) as never);
});

describe("acting once", () => {
  it("does nothing on a second run for the same record and date", async () => {
    givenActions(mail("S"));

    expect((await run()).executed).toBe(1);
    expect((await run()).executed).toBe(0);
    expect(mockQueueEmail).toHaveBeenCalledTimes(1);
    expect(mockPrisma.automationRule.updateMany).toHaveBeenCalledTimes(1);
    expect(
      mockPrisma.automationActionMark.createMany.mock.calls[0][0],
    ).toMatchObject({
      data: [{ assetId: occurrence.id, dueKey: "2027-01-02" }],
      skipDuplicates: true,
    });
  });

  it("acts once when two runs overlap", async () => {
    givenActions(mail("S"));

    await Promise.all([run(), run()]);

    expect(mockQueueEmail).toHaveBeenCalledTimes(1);
  });

  it("tries a failed action again, and only that one", async () => {
    givenActions(mail("first"), mail("second"));
    mockQueueEmail.mockResolvedValueOnce("id");
    mockQueueEmail.mockRejectedValueOnce(new Error("queue down"));

    await run();
    await run();

    expect(mockQueueEmail.mock.calls.map((call) => call[3])).toEqual([
      "first",
      "second",
      "second",
    ]);
  });

  it("acts again for an action that was changed, not for the others", async () => {
    givenActions(mail("first"), mail("second"));
    await run();
    mockQueueEmail.mockClear();

    givenActions(mail("first"), mail("changed"));
    await run();

    expect(mockQueueEmail.mock.calls.map((call) => call[3])).toEqual([
      "changed",
    ]);
  });
});
