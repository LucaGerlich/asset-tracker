import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log");
vi.mock("@/lib/audit-events");
vi.mock("@/lib/cache");
vi.mock("@/lib/organization-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organization-context")>()),
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-uuid-001" },
  }),
}));

import prisma from "@/lib/prisma";
import { PUT as putAccessoryCategory } from "@/app/api/accessoryCategory/route";
import { PUT as putAssetCategory } from "@/app/api/assetCategory/route";
import { PUT as putConsumableCategory } from "@/app/api/consumableCategory/route";
import { PUT as putLicenceCategory } from "@/app/api/licenceCategory/route";
import {
  PUT as putLocation,
  DELETE as deleteLocation,
} from "@/app/api/location/route";
import {
  PUT as putSupplier,
  DELETE as deleteSupplier,
} from "@/app/api/supplier/route";
import {
  PUT as putManufacturer,
  DELETE as deleteManufacturer,
} from "@/app/api/manufacturer/route";
import { PUT as putModel, DELETE as deleteModel } from "@/app/api/model/route";
import {
  PUT as putStatusType,
  DELETE as deleteStatusType,
} from "@/app/api/statusType/route";
import { DELETE as deleteConsumable } from "@/app/api/consumable/route";
import { DELETE as deleteLicence } from "@/app/api/licence/route";
import { PUT as putAsset } from "@/app/api/asset/route";
import { POST as postAdminApiKeys } from "@/app/api/admin/api-keys/route";
import { PATCH as patchAdminUsersIdPermissions } from "@/app/api/admin/users/[id]/permissions/route";
import { POST as postAdminSettingsGeneral } from "@/app/api/admin/settings/general/route";
import { POST as postAdminSettingsNotifications } from "@/app/api/admin/settings/notifications/route";
import { POST as postAuthForgotPassword } from "@/app/api/auth/forgot-password/route";
import { POST as postAuthResetPassword } from "@/app/api/auth/reset-password/route";
import { POST as postDashboardWidgets } from "@/app/api/dashboard/widgets/route";
import { POST as postTeamInvite } from "@/app/api/team/invite/route";
import { PUT as putUserAssetsUpdate } from "@/app/api/userAssets/update/route";
import { POST as postProcurementRequestsIdReject } from "@/app/api/procurement/requests/[id]/reject/route";
import { PATCH as patchNotification } from "@/app/api/notifications/[id]/route";
import { POST as postApprove } from "@/app/api/procurement/requests/[id]/approve/route";

const ID = "11111111-1111-4111-8111-111111111111";

type Handler = (
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) => Promise<Response | undefined>;

const handlers: [string, string, Handler][] = [
  ["PUT accessoryCategory", "PUT", putAccessoryCategory],
  ["PUT assetCategory", "PUT", putAssetCategory],
  ["PUT consumableCategory", "PUT", putConsumableCategory],
  ["PUT licenceCategory", "PUT", putLicenceCategory],
  ["PUT location", "PUT", putLocation],
  ["DELETE location", "DELETE", deleteLocation],
  ["PUT supplier", "PUT", putSupplier],
  ["DELETE supplier", "DELETE", deleteSupplier],
  ["PUT manufacturer", "PUT", putManufacturer],
  ["DELETE manufacturer", "DELETE", deleteManufacturer],
  ["PUT model", "PUT", putModel],
  ["DELETE model", "DELETE", deleteModel],
  ["PUT statusType", "PUT", putStatusType],
  ["DELETE statusType", "DELETE", deleteStatusType],
  ["DELETE consumable", "DELETE", deleteConsumable],
  ["DELETE licence", "DELETE", deleteLicence],
  ["PUT asset", "PUT", putAsset],
  ["POST admin/api-keys", "POST", postAdminApiKeys],
  ["PATCH admin/users/[id]/permissions", "PATCH", patchAdminUsersIdPermissions],
  ["POST admin/settings/notifications", "POST", postAdminSettingsNotifications],
  ["POST auth/reset-password", "POST", postAuthResetPassword],
  ["POST dashboard/widgets", "POST", postDashboardWidgets],
  ["POST team/invite", "POST", postTeamInvite],
  ["PUT userAssets/update", "PUT", putUserAssetsUpdate],
  [
    "POST procurement/requests/[id]/reject",
    "POST",
    postProcurementRequestsIdReject,
  ],
];

const db = prisma as unknown as Record<
  string,
  Record<string, ReturnType<typeof vi.fn>>
>;
const MODELS = ["purchaseRequest", "user", "userAssets"];

beforeEach(() => {
  vi.clearAllMocks();
  // Lookups that run before the body is read find a record.
  for (const model of MODELS) {
    db[model].findFirst.mockResolvedValue({
      id: ID,
      userid: ID,
      status: "pending_approval",
    });
  }
});

describe("a request body of null", () => {
  it.each(handlers)(
    "is answered with 400 by %s",
    async (_name, method, run) => {
      const res = await run(
        new NextRequest("http://localhost:3000/api/x", {
          method,
          headers: { "Content-Type": "application/json" },
          body: "null",
        }),
        { params: Promise.resolve({ id: ID }) },
      );

      expect(res?.status).toBe(400);
      expect(typeof (await res?.json())?.error).toBe("string");
    },
  );
});

// These read a body without values as "nothing to do", so null does the same.
describe("a request body of null that asks for nothing", () => {
  it.each([
    ["POST admin/settings/general", "POST", postAdminSettingsGeneral],
    ["POST auth/forgot-password", "POST", postAuthForgotPassword],
    ["PATCH notifications/[id]", "PATCH", patchNotification],
    ["POST procurement/requests/[id]/approve", "POST", postApprove],
  ] as [string, string, Handler][])(
    "is accepted by %s",
    async (_name, method, run) => {
      db.notification_queue.findFirst.mockResolvedValue({ id: ID });
      db.purchaseRequest.updateMany.mockResolvedValue({ count: 1 });
      db.purchaseRequest.findUniqueOrThrow.mockResolvedValue({
        id: ID,
        requester: {},
      });

      const res = await run(
        new NextRequest("http://localhost:3000/api/x", {
          method,
          headers: { "Content-Type": "application/json" },
          body: "null",
        }),
        { params: Promise.resolve({ id: ID }) },
      );

      expect(res?.status).toBe(200);
    },
  );
});
