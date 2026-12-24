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
vi.mock("@/lib/integrations/slack-teams", () => ({
  notifyIntegrations: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/organization-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organization-context")>()),
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-uuid-001" },
  }),
}));
vi.mock("@/lib/scim", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scim")>()),
  authenticateScim: vi
    .fn()
    .mockResolvedValue({ organizationId: "org-uuid-001" }),
}));
vi.mock("@/lib/deployment-mode", () => ({ isCloudMode: () => true }));
vi.mock("@/lib/legacy-billing", () => ({ isLegacyBillingActive: () => true }));
const stripeCall = vi.fn();
vi.mock("@/lib/stripe", () => ({
  PLANS: { starter: { priceId: "price_1" } },
  getStripe: () => ({
    customers: { create: stripeCall },
    checkout: { sessions: { create: stripeCall } },
  }),
}));

import prisma from "@/lib/prisma";
import {
  POST as postConsumable,
  PUT as putConsumable,
  PATCH as patchConsumable,
} from "@/app/api/consumable/route";
import {
  POST as postLicence,
  PUT as putLicence,
} from "@/app/api/licence/route";
import { POST as assignLicence } from "@/app/api/licence/assign/route";
import { DELETE as unassignLicence } from "@/app/api/licence/unassign/route";
import { POST as postMaintenance } from "@/app/api/maintenance/route";
import { PUT as putMaintenance } from "@/app/api/maintenance/[id]/route";
import { POST as completeMaintenance } from "@/app/api/maintenance/[id]/complete/route";
import { POST as postScim } from "@/app/api/scim/v2/Users/route";
import {
  PUT as putScim,
  PATCH as patchScim,
} from "@/app/api/scim/v2/Users/[id]/route";
import { POST as postRequest } from "@/app/api/requests/route";
import { POST as postSelfReturn } from "@/app/api/requests/self-return/route";
import { POST as postKitCheckout } from "@/app/api/kits/[id]/checkout/route";
import { PUT as putKit, DELETE as deleteKit } from "@/app/api/kits/route";
import { POST as postFilter } from "@/app/api/saved-filters/route";
import { PUT as putFilter } from "@/app/api/saved-filters/[id]/route";
import { POST as postBilling } from "@/app/api/billing/checkout/route";
import { POST as postFieldValues } from "@/app/api/custom-fields/values/route";
import {
  PUT as putCategory,
  DELETE as deleteCategory,
} from "@/app/api/componentCategory/route";
import {
  POST as postComponent,
  PUT as putComponent,
  DELETE as deleteComponent,
} from "@/app/api/components/route";
import { PUT as putComponentById } from "@/app/api/components/[id]/route";
import {
  POST as postCampaign,
  DELETE as deleteCampaign,
} from "@/app/api/audits/route";
import { PUT as putEula, DELETE as deleteEula } from "@/app/api/eula/route";
import { PUT as putWidgets } from "@/app/api/dashboard/widgets/route";

const ID = "11111111-1111-4111-8111-111111111111";
const NOT_IDS: unknown[] = [{}, [ID], 123, "abc"];
const NOT_TEXT: unknown[] = [{}, ["x"], 123];
const NOT_DATES: unknown[] = ["soon", {}, 123];
const NOT_BOOLEANS: unknown[] = ["yes", {}, 1];
const NOT_AMOUNTS: unknown[] = [{}, [1], true, "a lot", -1];
const NOT_COUNTS: unknown[] = [{}, 1.5, "2", -1];

const params = { params: Promise.resolve({ id: ID }) };

const json = (body: unknown, method = "POST") =>
  new NextRequest("http://localhost:3000/api/x", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const licence = {
  licencecategorytypeid: ID,
  manufacturerid: ID,
  supplierid: ID,
};
const maintenance = {
  title: "Service",
  assetId: ID,
  frequency: "monthly",
  nextDueDate: "2030-01-01",
};
const scimPatch = (path: string | undefined, value: unknown) =>
  patchScim(
    json({ Operations: [{ op: "replace", path, value }] }, "PATCH"),
    params,
  );

type Case = [
  string,
  string,
  unknown[],
  (value: unknown) => Promise<Response | undefined>,
];

const cases: Case[] = [
  [
    "PATCH consumable",
    "consumableid",
    NOT_IDS,
    (v) => patchConsumable(json({ consumableid: v, addQuantity: 1 }, "PATCH")),
  ],
  [
    "PATCH consumable",
    "addQuantity",
    [0, 1.5, "1"],
    (v) => patchConsumable(json({ consumableid: ID, addQuantity: v }, "PATCH")),
  ],
  [
    "PUT consumable",
    "purchasedate",
    NOT_DATES,
    (v) => putConsumable(json({ consumableid: ID, purchasedate: v }, "PUT")),
  ],
  [
    "PUT consumable",
    "_expectedVersion",
    NOT_DATES,
    (v) =>
      putConsumable(json({ consumableid: ID, _expectedVersion: v }, "PUT")),
  ],
  [
    "POST consumable",
    "purchasedate",
    NOT_DATES,
    (v) =>
      postConsumable(
        json({
          consumablename: "A",
          consumablecategorytypeid: ID,
          manufacturerid: ID,
          supplierid: ID,
          purchasedate: v,
        }),
      ),
  ],
  [
    "POST licence",
    "seatCount",
    [...NOT_COUNTS, 0],
    (v) => postLicence(json({ ...licence, seatCount: v })),
  ],
  [
    "POST licence",
    "expirationdate",
    NOT_DATES,
    (v) => postLicence(json({ ...licence, expirationdate: v })),
  ],
  [
    "PUT licence",
    "seatCount",
    NOT_COUNTS,
    (v) => putLicence(json({ licenceid: ID, seatCount: v }, "PUT")),
  ],
  [
    "PUT licence",
    "purchasedate",
    NOT_DATES,
    (v) => putLicence(json({ licenceid: ID, purchasedate: v }, "PUT")),
  ],
  [
    "POST licence/assign",
    "licenceId",
    NOT_IDS,
    (v) => assignLicence(json({ licenceId: v, userId: ID })),
  ],
  [
    "POST licence/assign",
    "userId",
    NOT_IDS,
    (v) => assignLicence(json({ licenceId: ID, userId: v })),
  ],
  [
    "DELETE licence/unassign",
    "licenceId",
    NOT_IDS,
    (v) => unassignLicence(json({ licenceId: v }, "DELETE")),
  ],
  ...(
    [
      ["assetId", NOT_IDS],
      ["assignedTo", [{}, [ID], 123, "abc"]],
      ["title", NOT_TEXT],
      ["description", NOT_TEXT],
      ["nextDueDate", NOT_DATES],
      ["estimatedCost", NOT_AMOUNTS],
      ["isActive", NOT_BOOLEANS],
    ] as const
  ).flatMap(([field, values]): Case[] => [
    [
      "POST maintenance",
      field,
      [...values],
      (v) => postMaintenance(json({ ...maintenance, [field]: v })),
    ],
    [
      "PUT maintenance/[id]",
      field,
      [...values],
      (v) => putMaintenance(json({ [field]: v }, "PUT"), params),
    ],
  ]),
  [
    "POST maintenance/[id]/complete",
    "notes",
    NOT_TEXT,
    (v) => completeMaintenance(json({ notes: v }), params),
  ],
  [
    "POST maintenance/[id]/complete",
    "actualCost",
    NOT_AMOUNTS,
    (v) => completeMaintenance(json({ actualCost: v }), params),
  ],
  [
    "POST scim/v2/Users",
    "userName",
    [...NOT_TEXT, ""],
    (v) => postScim(json({ userName: v })),
  ],
  [
    "POST scim/v2/Users",
    "externalId",
    NOT_TEXT,
    (v) => postScim(json({ userName: "a", externalId: v })),
  ],
  [
    "POST scim/v2/Users",
    "name.givenName",
    NOT_TEXT,
    (v) => postScim(json({ userName: "a", name: { givenName: v } })),
  ],
  [
    "PUT scim/v2/Users/[id]",
    "active",
    NOT_BOOLEANS,
    (v) => putScim(json({ active: v }, "PUT"), params),
  ],
  [
    "PUT scim/v2/Users/[id]",
    "userName",
    NOT_TEXT,
    (v) => putScim(json({ userName: v }, "PUT"), params),
  ],
  [
    "PATCH scim/v2/Users/[id]",
    "active",
    NOT_BOOLEANS,
    (v) => scimPatch("active", v),
  ],
  [
    "PATCH scim/v2/Users/[id]",
    "active in a value object",
    NOT_BOOLEANS,
    (v) => scimPatch(undefined, { active: v }),
  ],
  [
    "PATCH scim/v2/Users/[id]",
    "name.familyName",
    NOT_TEXT,
    (v) => scimPatch("name.familyName", v),
  ],
  [
    "PATCH scim/v2/Users/[id]",
    "externalId",
    NOT_TEXT,
    (v) => scimPatch("externalId", v),
  ],
  [
    "POST requests",
    "entityId",
    NOT_IDS,
    (v) =>
      postRequest(
        json({ entityType: "asset", entityId: v, status: "return_pending" }),
      ),
  ],
  [
    "POST requests/self-return",
    "entityId",
    NOT_IDS,
    (v) => postSelfReturn(json({ entityType: "asset", entityId: v })),
  ],
  [
    "POST requests/self-return",
    "notes",
    NOT_TEXT,
    (v) =>
      postSelfReturn(json({ entityType: "asset", entityId: ID, notes: v })),
  ],
  [
    "POST kits/[id]/checkout",
    "userId",
    NOT_IDS,
    (v) => postKitCheckout(json({ userId: v }), params),
  ],
  [
    "POST kits/[id]/checkout",
    "notes",
    NOT_TEXT,
    (v) => postKitCheckout(json({ userId: ID, notes: v }), params),
  ],
  ["PUT kits", "id", NOT_IDS, (v) => putKit(json({ id: v, name: "B" }, "PUT"))],
  ["DELETE kits", "id", NOT_IDS, (v) => deleteKit(json({ id: v }, "DELETE"))],
  [
    "POST saved-filters",
    "entity",
    [...NOT_TEXT, "x".repeat(51)],
    (v) =>
      postFilter(json({ name: "A", entity: v, filters: {}, isDefault: true })),
  ],
  [
    "POST saved-filters",
    "isDefault",
    NOT_BOOLEANS,
    (v) =>
      postFilter(
        json({ name: "A", entity: "asset", filters: {}, isDefault: v }),
      ),
  ],
  [
    "PUT saved-filters/[id]",
    "name",
    [...NOT_TEXT, "x".repeat(101)],
    (v) => putFilter(json({ name: v, isDefault: true }, "PUT"), params),
  ],
  [
    "PUT saved-filters/[id]",
    "isGlobal",
    NOT_BOOLEANS,
    (v) => putFilter(json({ isGlobal: v }, "PUT"), params),
  ],
  [
    "POST billing/checkout",
    "plan",
    [["starter"], {}, "toString"],
    (v) => postBilling(json({ plan: v })),
  ],
  [
    "POST custom-fields/values",
    "entityId",
    NOT_IDS,
    (v) =>
      postFieldValues(
        json({ entityType: "asset", entityId: v, values: { [ID]: "a" } }),
      ),
  ],
  [
    "POST custom-fields/values",
    "entityType",
    [["asset"], "toString", 123],
    (v) =>
      postFieldValues(
        json({ entityType: v, entityId: ID, values: { [ID]: "a" } }),
      ),
  ],
  [
    "POST custom-fields/values",
    "a value",
    NOT_TEXT,
    (v) =>
      postFieldValues(
        json({ entityType: "asset", entityId: ID, values: { [ID]: v } }),
      ),
  ],
  [
    "PUT componentCategory",
    "id",
    NOT_IDS,
    (v) => putCategory(json({ id: v, name: "B" }, "PUT")),
  ],
  [
    "DELETE componentCategory",
    "id",
    NOT_IDS,
    (v) => deleteCategory(json({ id: v }, "DELETE")),
  ],
  [
    "PUT components",
    "_expectedVersion",
    NOT_DATES,
    (v) => putComponent(json({ id: ID, _expectedVersion: v }, "PUT")),
  ],
  [
    "PUT components/[id]",
    "_expectedVersion",
    NOT_DATES,
    (v) => putComponentById(json({ _expectedVersion: v }, "PUT"), params),
  ],
  [
    "PUT components",
    "id",
    NOT_IDS,
    (v) => putComponent(json({ id: v, name: "B" }, "PUT")),
  ],
  [
    "PUT components",
    "purchaseDate",
    NOT_DATES,
    (v) => putComponent(json({ id: ID, purchaseDate: v }, "PUT")),
  ],
  [
    "POST components",
    "purchaseDate",
    NOT_DATES,
    (v) => postComponent(json({ name: "A", categoryId: ID, purchaseDate: v })),
  ],
  [
    "DELETE components",
    "id",
    NOT_IDS,
    (v) => deleteComponent(json({ id: v }, "DELETE")),
  ],
  [
    "POST audits",
    "dueDate",
    NOT_DATES,
    (v) => postCampaign(json({ name: "Q4", dueDate: v })),
  ],
  [
    "DELETE audits",
    "id",
    NOT_IDS,
    (v) => deleteCampaign(json({ id: v }, "DELETE")),
  ],
  [
    "PUT eula",
    "id",
    NOT_IDS,
    (v) => putEula(json({ id: v, name: "B" }, "PUT")),
  ],
  ["DELETE eula", "id", NOT_IDS, (v) => deleteEula(json({ id: v }, "DELETE"))],
  [
    "PUT dashboard/widgets",
    "position",
    NOT_COUNTS,
    (v) =>
      putWidgets(
        json({ widgets: [{ id: ID, position: v, visible: true }] }, "PUT"),
      ),
  ],
  [
    "PUT dashboard/widgets",
    "visible",
    NOT_BOOLEANS,
    (v) =>
      putWidgets(
        json({ widgets: [{ id: ID, position: 0, visible: v }] }, "PUT"),
      ),
  ],
  [
    "PUT dashboard/widgets",
    "id",
    NOT_TEXT,
    (v) =>
      putWidgets(
        json({ widgets: [{ id: v, position: 0, visible: true }] }, "PUT"),
      ),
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
  "auditCampaign",
  "component",
  "componentCategory",
  "consumable",
  "custom_field_values",
  "dashboardWidget",
  "eulaTemplate",
  "itemRequest",
  "kit",
  "kitItem",
  "licence",
  "maintenance_logs",
  "maintenance_schedules",
  "organization",
  "saved_filters",
  "sessions",
  "user",
  "userAccessoires",
  "userAssets",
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
    userId: "admin-uuid-001",
    licenceid: ID,
    consumableid: ID,
    accessorieid: ID,
    organizationId: "org-uuid-001",
    isActive: false,
    email: "a@example.com",
    frequency: "monthly",
    nextDueDate: new Date("2030-01-01"),
    totalQuantity: 1,
    remainingQuantity: 1,
    change_date: null,
    items: [],
  };
  for (const model of MODELS) {
    db[model].findFirst.mockResolvedValue(record);
    db[model].findUnique.mockResolvedValue(record);
  }
  // The duplicate checks of a new user or licence must not stop the request.
  db.user.findFirst.mockImplementation(async (args) =>
    args?.where?.OR ? null : record,
  );
});

describe.each(cases)("%s", (_handler, field, values, run) => {
  it.each(values.map((value) => [value]))(
    `refuses %j as ${field}`,
    async (value) => {
      const res = (await run(value))!;

      expect(res.status).toBe(400);
      const body = await res.json();
      // SCIM answers in its own error format.
      expect(typeof (body.error ?? body.detail)).toBe("string");
      for (const model of MODELS) {
        for (const write of WRITES) {
          expect(db[model][write]).not.toHaveBeenCalled();
        }
      }
      expect(stripeCall).not.toHaveBeenCalled();
    },
  );
});
