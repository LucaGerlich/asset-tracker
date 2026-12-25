import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log");
vi.mock("@/lib/audit-events");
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
vi.mock("@/lib/encryption", () => ({ encrypt: vi.fn((v: string) => v) }));
vi.mock("@/lib/url-validation", () => ({
  validateStorageEndpoint: vi.fn().mockResolvedValue({ valid: true }),
}));
const upload = vi.fn();
vi.mock("@/lib/storage", () => ({
  getStorage: vi.fn(async () => ({ upload })),
  getOrgStorage: vi.fn(async () => ({ upload })),
}));

import prisma from "@/lib/prisma";
import { DELETE as deleteAccessory } from "@/app/api/accessories/deleteAccessory/route";
import { PUT as putAccessory } from "@/app/api/accessories/route";
import { POST as postLabel } from "@/app/api/admin/labels/route";
import { PUT as putLabel } from "@/app/api/admin/labels/[id]/route";
import { POST as postEmail } from "@/app/api/admin/settings/email/route";
import { POST as postFreshdesk } from "@/app/api/admin/settings/freshdesk/route";
import { PUT as putStorage } from "@/app/api/admin/settings/storage/route";
import { PATCH as patchBulkPermissions } from "@/app/api/admin/users/bulk-permissions/route";
import {
  POST as postRole,
  DELETE as deleteRole,
} from "@/app/api/admin/users/[id]/roles/route";
import { POST as postTransition } from "@/app/api/admin/status-workflow/route";
import { DELETE as deleteRateLimit } from "@/app/api/admin/rate-limits/route";
import { POST as postAssetAttachment } from "@/app/api/asset/attachments/route";
import { PATCH as patchAssetAttachment } from "@/app/api/asset/attachments/[id]/route";
import { POST as postAttachment } from "@/app/api/attachments/route";
import { PATCH as patchAttachment } from "@/app/api/attachments/[id]/route";
import { POST as postQrSheet } from "@/app/api/asset/qrcode/bulk/route";
import { PUT as putStatus } from "@/app/api/asset/updateStatus/route";
import { POST as postAsset, PUT as putAsset } from "@/app/api/asset/route";
import { DELETE as deleteAsset } from "@/app/api/asset/deleteAsset/route";
import { POST as postCheckout } from "@/app/api/asset/checkout/route";
import { POST as postBulkCheckout } from "@/app/api/asset/checkout/bulk/route";
import {
  POST as postTemplate,
  PUT as putTemplate,
  DELETE as deleteTemplate,
} from "@/app/api/asset-templates/route";

const ID = "11111111-1111-4111-8111-111111111111";
const NOT_IDS: unknown[] = [{}, [ID], 123, "abc"];
const NOT_TEXT: unknown[] = [{}, ["x"], 123];
const NOT_DATES: unknown[] = ["soon", {}, 123];
const NOT_BOOLEANS: unknown[] = ["yes", {}, 1];

const params = { params: Promise.resolve({ id: ID }) };

const json = (body: unknown, method = "POST") =>
  new NextRequest("http://localhost:3000/api/x", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

const upl = (fields: Record<string, string | Blob>) => {
  const form = new FormData();
  form.append(
    "file",
    new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "a.png"),
  );
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  return new NextRequest("http://localhost:3000/api/x", {
    method: "POST",
    body: form,
  });
};

interface Case {
  handler: string;
  values: unknown[];
  run: (value: unknown) => Promise<Response | undefined>;
}

const cases: [string, string, Case["values"], Case["run"]][] = [
  [
    "DELETE accessories/deleteAccessory",
    "accessoryId",
    NOT_IDS,
    (v) => deleteAccessory(json({ accessoryId: v }, "DELETE")),
  ],
  [
    "PUT accessories",
    "accessorieid",
    NOT_IDS,
    (v) => putAccessory(json({ accessorieid: v }, "PUT")),
  ],
  [
    "PUT accessories",
    "_expectedVersion",
    NOT_DATES,
    (v) => putAccessory(json({ accessorieid: ID, _expectedVersion: v }, "PUT")),
  ],
  [
    "POST admin/labels",
    "isDefault",
    NOT_BOOLEANS,
    (v) => postLabel(json({ name: "A", isDefault: v })),
  ],
  [
    "POST admin/labels",
    "name",
    NOT_TEXT,
    (v) => postLabel(json({ name: v, isDefault: true })),
  ],
  [
    "PUT admin/labels/[id]",
    "isDefault",
    NOT_BOOLEANS,
    (v) => putLabel(json({ isDefault: v }, "PUT"), params),
  ],
  [
    "PUT admin/labels/[id]",
    "width",
    [{}, "wide", null],
    (v) => putLabel(json({ width: v, isDefault: true }, "PUT"), params),
  ],
  [
    "POST admin/settings/email",
    "secretAccessKey",
    NOT_TEXT,
    (v) => postEmail(json({ provider: "ses", secretAccessKey: v })),
  ],
  [
    "POST admin/settings/freshdesk",
    "domain",
    [true, ["acme"], 123],
    (v) => postFreshdesk(json({ domain: v })),
  ],
  [
    "POST admin/settings/freshdesk",
    "apiKey",
    NOT_TEXT,
    (v) => postFreshdesk(json({ domain: "acme", apiKey: v })),
  ],
  [
    "PUT admin/settings/storage",
    "bucket",
    NOT_TEXT,
    (v) =>
      putStorage(
        json(
          {
            endpoint: "https://s3.example.com",
            bucket: v,
            accessKey: "a",
            secretKey: "b",
          },
          "PUT",
        ),
      ),
  ],
  [
    "PATCH admin/users/bulk-permissions",
    "userIds",
    NOT_IDS,
    (v) =>
      patchBulkPermissions(
        json({ userIds: [v], updates: { canrequest: true } }, "PATCH"),
      ),
  ],
  [
    "POST admin/users/[id]/roles",
    "roleId",
    NOT_IDS,
    (v) => postRole(json({ roleId: v }), params),
  ],
  [
    "DELETE admin/users/[id]/roles",
    "roleId",
    NOT_IDS,
    (v) => deleteRole(json({ roleId: v }, "DELETE"), params),
  ],
  [
    "POST admin/status-workflow",
    "requiredRole",
    // Nothing checks a role on a status change, so a rule that asks for one is
    // refused instead of being stored without effect.
    ["Asset Manager", ...NOT_TEXT],
    (v) =>
      postTransition(
        json({
          fromStatusId: ID,
          toStatusId: ID.replace("1", "2"),
          requiredRole: v,
        }),
      ),
  ],
  [
    "POST admin/status-workflow",
    "fromStatusId",
    NOT_IDS,
    (v) => postTransition(json({ fromStatusId: v, toStatusId: ID })),
  ],
  [
    "DELETE admin/rate-limits",
    "key",
    NOT_TEXT,
    (v) => deleteRateLimit(json({ key: v }, "DELETE")),
  ],
  [
    "POST asset/attachments",
    "assetId",
    ["abc", new File([], "")],
    (v) => postAssetAttachment(upl({ assetId: v as string })),
  ],
  [
    "PATCH asset/attachments/[id]",
    "isPrimary",
    NOT_BOOLEANS,
    (v) => patchAssetAttachment(json({ isPrimary: v }, "PATCH"), params),
  ],
  [
    "POST attachments",
    "entityId",
    ["abc", new File([], "")],
    (v) =>
      postAttachment(upl({ entityType: "accessory", entityId: v as string })),
  ],
  [
    "PATCH attachments/[id]",
    "isPrimary",
    NOT_BOOLEANS,
    (v) =>
      patchAttachment(
        json({ entityType: "accessory", isPrimary: v }, "PATCH"),
        params,
      ),
  ],
  [
    "POST asset/qrcode/bulk",
    "assetIds",
    NOT_IDS,
    (v) => postQrSheet(json({ assetIds: [v] })),
  ],
  [
    "PUT asset/updateStatus",
    "assetId",
    NOT_IDS,
    (v) => putStatus(json({ assetId: v, statusTypeId: ID }, "PUT")),
  ],
  [
    "PUT asset/updateStatus",
    "statusTypeId",
    NOT_IDS,
    (v) => putStatus(json({ assetId: ID, statusTypeId: v }, "PUT")),
  ],
  [
    "PUT asset/updateStatus",
    "_expectedVersion",
    NOT_DATES,
    (v) =>
      putStatus(
        json({ assetId: ID, statusTypeId: ID, _expectedVersion: v }, "PUT"),
      ),
  ],
  [
    "POST asset",
    "warrantyExpires",
    NOT_DATES,
    (v) =>
      postAsset(
        json({
          assetname: "A",
          assettag: "T",
          serialnumber: "S",
          warrantyExpires: v,
        }),
      ),
  ],
  [
    "POST asset",
    "purchasedate",
    ["2030-13-01"],
    (v) =>
      postAsset(
        json({
          assetname: "A",
          assettag: "T",
          serialnumber: "S",
          purchasedate: v,
        }),
      ),
  ],
  [
    "PUT asset",
    "purchasedate",
    NOT_DATES,
    (v) => putAsset(json({ assetid: ID, purchasedate: v }, "PUT")),
  ],
  [
    "PUT asset",
    "warrantyExpires",
    NOT_DATES,
    (v) => putAsset(json({ assetid: ID, warrantyExpires: v }, "PUT")),
  ],
  [
    "PUT asset",
    "_expectedVersion",
    NOT_DATES,
    (v) => putAsset(json({ assetid: ID, _expectedVersion: v }, "PUT")),
  ],
  [
    "DELETE asset/deleteAsset",
    "assetId",
    NOT_IDS,
    (v) => deleteAsset(json({ assetId: v }, "DELETE")),
  ],
  [
    "POST asset/checkout",
    "expectedReturn",
    NOT_DATES,
    (v) =>
      postCheckout(json({ assetId: ID, checkedOutTo: ID, expectedReturn: v })),
  ],
  [
    "POST asset/checkout/bulk",
    "expectedReturn",
    NOT_DATES,
    (v) =>
      postBulkCheckout(
        json({ assetIds: [ID], checkedOutTo: ID, expectedReturn: v }),
      ),
  ],
  ...[
    "assetcategorytypeid",
    "manufacturerid",
    "modelid",
    "statustypeid",
    "locationid",
    "supplierid",
  ].flatMap((field): typeof cases => [
    [
      "POST asset-templates",
      field,
      NOT_IDS,
      (v) => postTemplate(json({ name: "A", [field]: v })),
    ],
    [
      "PUT asset-templates",
      field,
      NOT_IDS,
      (v) => putTemplate(json({ id: ID, [field]: v }, "PUT")),
    ],
  ]),
  [
    "PUT asset-templates",
    "id",
    NOT_IDS,
    (v) => putTemplate(json({ id: v, name: "B" }, "PUT")),
  ],
  [
    "DELETE asset-templates",
    "id",
    NOT_IDS,
    (v) => deleteTemplate(json({ id: v }, "DELETE")),
  ],
];

const WRITES = ["create", "update", "updateMany", "upsert", "delete"] as const;
const MODELS = [
  "accessories",
  "userAccessoires",
  "label_templates",
  "system_settings",
  "organizationStorageConfig",
  "user",
  "userRole",
  "status_transitions",
  "asset",
  "assetCheckout",
  "asset_attachments",
  "accessory_attachments",
  "assetTemplate",
] as const;

type Mocked = Record<string, ReturnType<typeof vi.fn>>;
const db = prisma as unknown as Record<string, Mocked>;

beforeEach(() => {
  vi.clearAllMocks();
  // Every lookup finds a record, so only the body check can stop a write.
  const record = {
    id: ID,
    assetid: ID,
    accessorieid: ID,
    userid: ID,
    statustypeid: ID,
    locationid: ID,
    assetId: ID,
    accessoryId: ID,
    organizationId: "org-uuid-001",
    change_date: null,
  };
  for (const model of [...MODELS, "statusType", "role"]) {
    db[model].findFirst.mockResolvedValue(record);
    db[model].findUnique.mockResolvedValue(record);
  }
  db.statusType.findMany.mockResolvedValue([record, record]);
});

describe.each(cases)("%s", (_handler, field, values, run) => {
  it.each(values.map((value) => [value]))(
    `refuses %j as ${field}`,
    async (value) => {
      const res = (await run(value))!;

      expect(res.status).toBe(400);
      expect(typeof (await res.json()).error).toBe("string");
      for (const model of MODELS) {
        for (const write of [...WRITES, "deleteMany"]) {
          expect(db[model][write]).not.toHaveBeenCalled();
        }
      }
      expect(upload).not.toHaveBeenCalled();
      expect(prisma.$executeRawUnsafe).not.toHaveBeenCalled();
    },
  );
});
