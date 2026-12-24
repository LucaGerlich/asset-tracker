import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log");
vi.mock("@/lib/cache");
vi.mock("@/lib/webhooks", () => ({
  triggerWebhook: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/organization-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organization-context")>()),
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-uuid-001" },
  }),
}));

import { PUT as putNotifications } from "@/app/api/user/notification-preferences/route";
import prisma from "@/lib/prisma";
import { invalidateCacheByPrefix } from "@/lib/cache";
import { POST as assignAccessory } from "@/app/api/userAccessoires/assign/route";
import { DELETE as unassignAccessory } from "@/app/api/userAccessoires/unassign/route";
import { POST as assignAsset } from "@/app/api/userAssets/assign/route";
import { DELETE as unassignAsset } from "@/app/api/userAssets/unassign/route";
import { POST as postComment } from "@/app/api/tickets/[id]/comments/route";
import { PATCH as patchTicket } from "@/app/api/tickets/[id]/route";
import { POST as postTicket } from "@/app/api/tickets/route";
import { PUT as putPreferences } from "@/app/api/user/preferences/route";
import { PUT as putUser } from "@/app/api/user/route";
import {
  POST as postStatusType,
  PUT as putStatusType,
} from "@/app/api/statusType/route";
import { POST as resetPassword } from "@/app/api/auth/reset-password/route";
import { POST as acceptInvite } from "@/app/api/team/invite/[token]/route";
import { PUT as putInvite } from "@/app/api/team/invite/route";
import { POST as testEmail } from "@/app/api/admin/settings/email/test/route";
import { POST as testFreshdesk } from "@/app/api/admin/settings/freshdesk/test/route";
import { POST as testIntegration } from "@/app/api/admin/settings/integrations/test/route";
import { POST as testStorage } from "@/app/api/admin/settings/storage/test/route";
import { DELETE as deleteTransition } from "@/app/api/admin/status-workflow/route";

const ID = "11111111-1111-4111-8111-111111111111";
const NOT_IDS: unknown[] = [{}, [ID], 123, "abc"];
const NOT_TEXT: unknown[] = [{}, ["x"], 123];
const NOT_CHOICES: unknown[] = [{}, ["low"], 123, "someday"];
const NOT_BOOLEANS: unknown[] = ["yes", {}, 1];

const params = { params: Promise.resolve({ id: ID }) };
const token = { params: Promise.resolve({ token: "invite-token" }) };

const json = (body: unknown, method = "POST") =>
  new NextRequest("http://localhost:3000/api/x", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const newMember = {
  firstname: "Ada",
  lastname: "Byron",
  password: "long-enough-password",
};

type Case = [
  string,
  string,
  unknown[],
  (value: unknown) => Promise<Response | undefined>,
];

const cases: Case[] = [
  [
    "POST userAccessoires/assign",
    "userId",
    NOT_IDS,
    (v) => assignAccessory(json({ userId: v, accessorieId: ID })),
  ],
  [
    "POST userAccessoires/assign",
    "accessorieId",
    NOT_IDS,
    (v) => assignAccessory(json({ userId: ID, accessorieId: v })),
  ],
  [
    "DELETE userAccessoires/unassign",
    "userId",
    NOT_IDS,
    (v) => unassignAccessory(json({ userId: v, accessorieId: ID }, "DELETE")),
  ],
  [
    "DELETE userAccessoires/unassign",
    "accessorieId",
    NOT_IDS,
    (v) => unassignAccessory(json({ userId: ID, accessorieId: v }, "DELETE")),
  ],
  [
    "POST userAssets/assign",
    "userId",
    NOT_IDS,
    (v) => assignAsset(json({ userId: v, assetId: ID })),
  ],
  [
    "POST userAssets/assign",
    "assetId",
    NOT_IDS,
    (v) => assignAsset(json({ userId: ID, assetId: v })),
  ],
  [
    "DELETE userAssets/unassign",
    "userId",
    NOT_IDS,
    (v) => unassignAsset(json({ userId: v, assetId: ID }, "DELETE")),
  ],
  [
    "DELETE userAssets/unassign",
    "assetId",
    NOT_IDS,
    (v) => unassignAsset(json({ userId: ID, assetId: v }, "DELETE")),
  ],
  [
    "POST tickets/[id]/comments",
    "comment",
    [...NOT_TEXT, ""],
    (v) => postComment(json({ comment: v }), params),
  ],
  [
    "PATCH tickets/[id]",
    "status",
    NOT_CHOICES,
    (v) => patchTicket(json({ status: v }, "PATCH"), params),
  ],
  [
    "PATCH tickets/[id]",
    "priority",
    NOT_CHOICES,
    (v) => patchTicket(json({ priority: v }, "PATCH"), params),
  ],
  [
    "POST tickets",
    "title",
    [...NOT_TEXT, "", "x".repeat(256)],
    (v) => postTicket(json({ title: v })),
  ],
  [
    "POST tickets",
    "description",
    NOT_TEXT,
    (v) => postTicket(json({ title: "T", description: v })),
  ],
  [
    "POST tickets",
    "priority",
    NOT_CHOICES,
    (v) => postTicket(json({ title: "T", priority: v })),
  ],
  [
    "PUT user/preferences",
    "pageSize",
    [{}, 1.5, "20", 0],
    (v) => putPreferences(json({ pageSize: v }, "PUT")),
  ],
  [
    "PUT user/preferences",
    "theme",
    [...NOT_TEXT, "x".repeat(21)],
    (v) => putPreferences(json({ theme: v }, "PUT")),
  ],
  [
    "PUT user/preferences",
    "onboardingCompleted",
    NOT_BOOLEANS,
    (v) => putPreferences(json({ onboardingCompleted: v }, "PUT")),
  ],
  [
    "PUT user/preferences",
    "helpDismissed",
    ["tip", {}, [1]],
    (v) => putPreferences(json({ helpDismissed: v }, "PUT")),
  ],
  [
    "PUT user",
    "userid",
    NOT_IDS,
    (v) =>
      putUser(
        json({ userid: v, firstname: "A", _expectedVersion: null }, "PUT"),
      ),
  ],
  [
    "PUT user",
    "_expectedVersion",
    ["soon", {}, 123],
    (v) =>
      putUser(json({ userid: ID, firstname: "A", _expectedVersion: v }, "PUT")),
  ],
  [
    "PUT user",
    "password",
    [{}, ["long-enough-password"], 123456789012],
    (v) => putUser(json({ userid: ID, password: v }, "PUT")),
  ],
  ...["emailAssignments", "emailLowStock"].map((field): Case => [
    "PUT user/notification-preferences",
    field,
    NOT_BOOLEANS,
    (v) => putNotifications(json({ [field]: v }, "PUT")),
  ]),
  ...["licenseExpiryDays", "maintenanceReminderDays", "lowStockThreshold"].map(
    (field): Case => [
      "PUT user/notification-preferences",
      field,
      [{}, "soon", "5", 1.5, -1, null],
      (v) => putNotifications(json({ [field]: v }, "PUT")),
    ],
  ),
  [
    "PUT user/notification-preferences",
    "the body",
    [[], "x", null],
    (v) => putNotifications(json(v, "PUT")),
  ],
  [
    "POST statusType",
    "isDefault",
    NOT_BOOLEANS,
    (v) => postStatusType(json({ statustypename: "S", isDefault: v })),
  ],
  [
    "POST statusType",
    "color",
    [{}, 123, "#1234567"],
    (v) => postStatusType(json({ statustypename: "S", color: v })),
  ],
  [
    "PUT statusType",
    "isDefault",
    NOT_BOOLEANS,
    (v) => putStatusType(json({ statustypeid: ID, isDefault: v }, "PUT")),
  ],
  [
    "PUT statusType",
    "color",
    [{}, 123, "#1234567"],
    (v) => putStatusType(json({ statustypeid: ID, color: v }, "PUT")),
  ],
  [
    "POST team/invite/[token]",
    "firstname",
    NOT_TEXT,
    (v) => acceptInvite(json({ ...newMember, firstname: v }), token),
  ],
  [
    "POST team/invite/[token]",
    "lastname",
    NOT_TEXT,
    (v) => acceptInvite(json({ ...newMember, lastname: v }), token),
  ],
  [
    "POST team/invite/[token]",
    "password",
    [123456789012, { length: 20 }, "x".repeat(129)],
    (v) => acceptInvite(json({ ...newMember, password: v }), token),
  ],
  [
    "POST auth/reset-password",
    "email",
    NOT_TEXT,
    (v) =>
      resetPassword(
        json({ token: "t", email: v, password: newMember.password }),
      ),
  ],
  [
    "PUT team/invite",
    "id",
    NOT_IDS,
    (v) => putInvite(json({ id: v, status: "revoked" }, "PUT")),
  ],
  [
    "POST settings/email/test",
    "email",
    NOT_TEXT,
    (v) => testEmail(json({ email: v })),
  ],
  [
    "POST settings/freshdesk/test",
    "domain",
    NOT_TEXT,
    (v) => testFreshdesk(json({ domain: v, apiKey: "key" })),
  ],
  [
    "POST settings/integrations/test",
    "channel",
    NOT_TEXT,
    (v) =>
      testIntegration(
        json({
          type: "slack",
          webhookUrl: "https://example.com/hook",
          channel: v,
        }),
      ),
  ],
  [
    "POST settings/storage/test",
    "bucket",
    NOT_TEXT,
    (v) => testStorage(json({ endpoint: "https://s3.example.com", bucket: v })),
  ],
  [
    "DELETE status-workflow",
    "id",
    NOT_IDS,
    (v) => deleteTransition(json({ id: v }, "DELETE")),
  ],
];

const WRITES = [
  "create",
  "createMany",
  "update",
  "updateMany",
  "upsert",
  "delete",
  "deleteMany",
] as const;
const MODELS = [
  "accessories",
  "accounts",
  "asset",
  "assetCheckout",
  "itemRequest",
  "notification_preferences",
  "sessions",
  "statusType",
  "status_transitions",
  "teamInvitation",
  "ticket_comments",
  "tickets",
  "user",
  "userAccessoires",
  "userAssets",
  "userRole",
  "user_preferences",
] as const;

type Mocked = Record<string, ReturnType<typeof vi.fn>>;
const db = prisma as unknown as Record<string, Mocked>;

beforeEach(() => {
  vi.clearAllMocks();
  // Every lookup finds a record, so only the body check can stop a write.
  const record = {
    id: ID,
    assetid: ID,
    userid: ID,
    accessorieid: ID,
    statustypeid: ID,
    organizationId: "org-uuid-001",
    change_date: null,
  };
  for (const model of MODELS) {
    db[model].findFirst.mockResolvedValue(record);
    db[model].findUnique.mockResolvedValue(record);
  }
  // A pending invitation for an address that has no account yet.
  db.teamInvitation.findUnique.mockResolvedValue({
    id: ID,
    email: "new@example.com",
    status: "pending",
    expiresAt: new Date("2099-01-01"),
    organization: { id: "org-uuid-001", isActive: true },
    role: null,
  });
  db.user.findFirst.mockImplementation(async (args) =>
    args?.where?.email ? null : record,
  );
});

describe.each(cases)("%s", (_handler, field, values, run) => {
  it.each(values.map((value) => [value]))(
    `refuses %j as ${field}`,
    async (value) => {
      const res = (await run(value))!;

      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
      for (const model of MODELS) {
        for (const write of WRITES) {
          expect(db[model][write]).not.toHaveBeenCalled();
        }
      }
    },
  );
});

describe("writes use the record that was looked up", () => {
  it("saves the one notification preference the settings page sends", async () => {
    const res = await putNotifications(json({ emailLowStock: false }, "PUT"));

    expect(res.status).toBe(200);
    expect(db.notification_preferences.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: { emailLowStock: false, updatedAt: expect.any(Date) },
      }),
    );
  });

  it("removes accessory assignments only inside the caller's organization", async () => {
    vi.mocked(invalidateCacheByPrefix).mockResolvedValue(undefined);
    const res = await unassignAccessory(
      json({ userId: ID, accessorieId: ID }, "DELETE"),
    );

    expect(res.status).toBe(200);
    expect(db.userAccessoires.deleteMany).toHaveBeenCalledWith({
      where: {
        userid: ID,
        accessorieid: ID,
        accessories: { organizationId: "org-uuid-001" },
      },
    });
  });
});
