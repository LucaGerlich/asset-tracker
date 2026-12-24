import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
vi.mock("@/lib/audit-log", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/audit-log")>()),
  createAuditLog: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/organization-context", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/organization-context")>()),
  getOrganizationContext: vi.fn().mockResolvedValue({
    organization: { id: "org-uuid-001" },
  }),
}));
vi.mock("@/lib/org-references", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/org-references")>()),
  findForeignReference: vi.fn().mockResolvedValue(null),
}));
vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ success: true }),
  getClientIP: vi.fn().mockReturnValue("127.0.0.1"),
  createRateLimitResponse: vi.fn(),
}));
vi.mock("@/lib/api-keys", () => ({
  generateApiKey: vi
    .fn()
    .mockResolvedValue({ key: "at_secret", prefix: "at_secret", hash: "h" }),
}));
vi.mock("@/lib/rbac", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/rbac")>()),
  getUserPermissions: vi.fn().mockResolvedValue(new Set(["asset:view"])),
}));
vi.mock("@/lib/scim", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/scim")>()),
  authenticateScim: vi
    .fn()
    .mockResolvedValue({ organizationId: "org-uuid-001" }),
}));

import prisma from "@/lib/prisma";
import {
  createAccessorySchema,
  createAssetSchema,
  createComponentSchema,
  createConsumableSchema,
  createLicenseSchema,
  updateAccessorySchema,
  updateAssetSchema,
  updateComponentSchema,
  updateConsumableSchema,
  updateLicenseSchema,
} from "@/lib/validation";
import { POST as postAccessory } from "@/app/api/accessories/route";
import { POST as addAsset } from "@/app/api/asset/addAsset/route";
import { POST as postApiKey } from "@/app/api/admin/api-keys/route";
import { POST as approve } from "@/app/api/procurement/requests/[id]/approve/route";
import { POST as reject } from "@/app/api/procurement/requests/[id]/reject/route";
import { POST as completeMaintenance } from "@/app/api/maintenance/[id]/complete/route";
import { PATCH as patchNotification } from "@/app/api/notifications/[id]/route";
import { POST as postRequest } from "@/app/api/requests/route";
import { POST as postInvite } from "@/app/api/team/invite/route";
import { POST as resetPassword } from "@/app/api/auth/reset-password/route";
import { POST as setPassword } from "@/app/api/auth/set-password/route";
import { POST as register } from "@/app/api/auth/register/route";
import { POST as setup } from "@/app/api/setup/route";
import { PATCH as patchPermissions } from "@/app/api/admin/users/[id]/permissions/route";
import { POST as createScimUser } from "@/app/api/scim/v2/Users/route";
import {
  PUT as replaceScimUser,
  PATCH as patchScimUser,
} from "@/app/api/scim/v2/Users/[id]/route";
import { POST as testFreshdesk } from "@/app/api/admin/settings/freshdesk/test/route";

const ID = "11111111-1111-4111-8111-111111111111";
const NUL = String.fromCharCode(0);
const params = { params: Promise.resolve({ id: ID }) };

/** A request with exactly this text as its body. */
const raw = (text: string | undefined, method = "POST") =>
  new NextRequest("http://localhost:3000/api/x", {
    method,
    headers: { "Content-Type": "application/json" },
    body: text,
  });
const json = (body: unknown, method = "POST") =>
  raw(JSON.stringify(body), method);

const answer = async (res: Response | undefined) => ({
  status: res!.status,
  body: (await res!.json()) as Record<string, unknown>,
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("numbers in request bodies", () => {
  const fields = [
    ["createAsset", "purchaseprice", createAssetSchema],
    ["createAsset", "warrantyMonths", createAssetSchema],
    ["updateAsset", "purchaseprice", updateAssetSchema],
    ["updateAsset", "warrantyMonths", updateAssetSchema],
    ["createAccessory", "purchaseprice", createAccessorySchema],
    ["updateAccessory", "purchaseprice", updateAccessorySchema],
    ["createLicense", "purchaseprice", createLicenseSchema],
    ["updateLicense", "purchaseprice", updateLicenseSchema],
    ["createConsumable", "purchaseprice", createConsumableSchema],
    ["updateConsumable", "purchaseprice", updateConsumableSchema],
    ["createComponent", "purchasePrice", createComponentSchema],
    ["updateComponent", "purchasePrice", updateComponentSchema],
  ] as const;

  it.each(fields)("%s %s", (_name, field, schema) => {
    const check = (value: unknown) =>
      schema.partial().safeParse({ [field]: value });

    for (const value of [true, false, [], ["5"], {}, "abc", -1]) {
      expect(check(value).success, JSON.stringify(value)).toBe(false);
    }
    expect(check(12).data).toMatchObject({ [field]: 12 });
    expect(check("12").data).toMatchObject({ [field]: 12 });
    expect(check(null).data).toMatchObject({ [field]: null });
    expect(check("").success).toBe(true);
    expect(check(undefined).success).toBe(true);
  });

  it("keeps an empty licence price empty", () => {
    expect(updateLicenseSchema.safeParse({ purchaseprice: "" }).data).toEqual({
      purchaseprice: null,
    });
  });
});

const accessory = {
  accessoriename: "Mouse",
  accessorietag: "M-1",
  manufacturerid: ID,
  statustypeid: ID,
  accessoriecategorytypeid: ID,
  locationid: ID,
  supplierid: ID,
  modelid: ID,
};

describe("POST accessories and asset/addAsset", () => {
  const asset = { assetname: "a", assettag: "t", serialnumber: "s" };

  it.each([true, [], ["5"]])("refuse the price %j", async (purchaseprice) => {
    const first = await postAccessory(json({ ...accessory, purchaseprice }));
    const second = await addAsset(json({ ...asset, purchaseprice }));

    expect(first!.status).toBe(400);
    expect(second!.status).toBe(400);
    expect(prisma.accessories.create).not.toHaveBeenCalled();
    expect(prisma.asset.create).not.toHaveBeenCalled();
  });

  it.each(["soon", "2026-13-45"])(
    "refuses the purchase date %j",
    async (purchasedate) => {
      const res = await postAccessory(json({ ...accessory, purchasedate }));

      expect(res!.status).toBe(400);
      expect(prisma.accessories.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    [null, null],
    ["", null],
    ["12.50", 12.5],
  ])("stores the price the form sends as %j", async (sent, stored) => {
    vi.mocked(prisma.accessories.create).mockResolvedValue({
      accessorieid: ID,
    } as never);

    const res = await postAccessory(
      json({ ...accessory, purchaseprice: sent, purchasedate: "2026-01-31" }),
    );

    expect(res!.status).toBe(201);
    expect(prisma.accessories.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        purchaseprice: stored,
        purchasedate: new Date("2026-01-31T00:00:00.000Z"),
      }),
    });
  });
});

describe("POST admin/api-keys", () => {
  const key = { name: "CI", scopes: ["asset:view"] };

  beforeEach(() => {
    vi.mocked(prisma.apiKey.create).mockResolvedValue({ id: ID } as never);
  });

  it.each([false, true, 0, [], ["2099-01-01"], {}, "soon", "January 1 2099"])(
    "refuses expiresAt %j",
    async (expiresAt) => {
      const res = await answer(await postApiKey(json({ ...key, expiresAt })));

      expect(res).toEqual({
        status: 400,
        body: { error: "expiresAt must be a valid future date" },
      });
      expect(prisma.apiKey.create).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ name: 5 }, "Name is required"],
    [{ name: "  " }, "Name is required"],
    [{ name: "x".repeat(101) }, "Name must be 100 characters or less"],
    [{ scopes: "asset:view" }, "At least one scope is required"],
    [{ scopes: [] }, "At least one scope is required"],
    [{ scopes: ["nope"] }, "Invalid scopes: nope"],
    [{ scopes: [1] }, "Invalid scopes: 1"],
  ])("answers %j with its sentence", async (change, error) => {
    const res = await answer(await postApiKey(json({ ...key, ...change })));

    expect(res).toEqual({ status: 400, body: { error } });
  });

  it.each([undefined, null, "", "2099-01-01", "2099-01-01T10:00:00Z"])(
    "accepts expiresAt %j",
    async (expiresAt) => {
      const res = await postApiKey(json({ ...key, expiresAt }));

      expect(res!.status).toBe(201);
    },
  );
});

describe("procurement decisions", () => {
  beforeEach(() => {
    vi.mocked(prisma.purchaseRequest.findFirst).mockResolvedValue({
      id: ID,
      requesterId: "someone",
      title: "Laptops",
      notes: null,
    } as never);
    vi.mocked(prisma.purchaseRequest.updateMany).mockResolvedValue({
      count: 1,
    });
    vi.mocked(prisma.purchaseRequest.findUniqueOrThrow).mockResolvedValue({
      id: ID,
    } as never);
  });

  it.each([1, true, ["ok"], {}])(
    "refuses notes and reason %j",
    async (value) => {
      const approved = await answer(
        await approve(json({ notes: value }), params),
      );
      const rejected = await answer(
        await reject(json({ reason: value }), params),
      );

      expect(approved).toEqual({
        status: 400,
        body: { error: "Notes must be text" },
      });
      expect(rejected).toEqual({
        status: 400,
        body: { error: "Rejection reason must be text" },
      });
      expect(prisma.purchaseRequest.updateMany).not.toHaveBeenCalled();
    },
  );

  it("refuses an approval body that is not JSON", async () => {
    const res = await approve(raw("{notes"), params);

    expect(res!.status).toBe(400);
    expect(prisma.purchaseRequest.updateMany).not.toHaveBeenCalled();
  });

  it("asks for the reason of a rejection", async () => {
    for (const body of [{}, { reason: "" }, { reason: null }, null]) {
      expect(await answer(await reject(json(body), params))).toEqual({
        status: 400,
        body: { error: "Rejection reason is required" },
      });
    }
  });

  it.each([undefined, "", "null", "{}", '{"notes":null}', '{"notes":"ok"}'])(
    "approves with the body %j",
    async (body) => {
      const res = await approve(raw(body), params);

      expect(res!.status).toBe(200);
    },
  );

  it("rejects with a reason", async () => {
    const res = await reject(json({ reason: "Too expensive" }), params);

    expect(res!.status).toBe(200);
  });
});

describe("routes whose body is optional", () => {
  beforeEach(() => {
    vi.mocked(prisma.maintenance_schedules.findFirst).mockResolvedValue({
      id: ID,
      frequency: "monthly",
      nextDueDate: new Date("2026-01-01"),
    } as never);
    vi.mocked(prisma.notification_queue.findFirst).mockResolvedValue({
      id: ID,
    } as never);
    vi.mocked(prisma.notification_queue.update).mockResolvedValue({
      id: ID,
    } as never);
  });

  it("refuse a body that is not JSON", async () => {
    const completed = await completeMaintenance(raw("done"), params);
    const read = await patchNotification(raw("read", "PATCH"), params);

    expect(completed!.status).toBe(400);
    expect(read!.status).toBe(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(prisma.notification_queue.update).not.toHaveBeenCalled();
  });

  it("accept an empty body", async () => {
    vi.mocked(prisma.$transaction).mockResolvedValueOnce({
      log: {},
      updatedSchedule: {},
    } as never);

    const completed = await completeMaintenance(raw(undefined), params);
    const read = await patchNotification(raw(undefined, "PATCH"), params);

    expect(completed!.status).toBe(201);
    expect(read!.status).toBe(200);
  });
});

describe("POST requests status", () => {
  it.each([1, null, ["return_pending"], {}])("refuses %j", async (status) => {
    const res = await postRequest(
      json({ entityType: "asset", entityId: ID, status }),
    );

    expect(res!.status).toBe(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });
});

describe("POST team/invite", () => {
  it.each([0, false, "", [], "admin"])("refuses roleId %j", async (roleId) => {
    const res = await answer(
      await postInvite(json({ email: "new@example.com", roleId })),
    );

    expect(res).toEqual({
      status: 400,
      body: { error: "Role not found in your organization" },
    });
    expect(prisma.teamInvitation.create).not.toHaveBeenCalled();
  });

  it.each([undefined, null])("invites with roleId %j", async (roleId) => {
    vi.mocked(prisma.teamInvitation.create).mockResolvedValue({
      id: ID,
      organization: { name: "Org" },
      inviter: { firstname: "A", lastname: "B" },
    } as never);

    const res = await postInvite(json({ email: "new@example.com", roleId }));

    expect(res!.status).toBe(201);
  });

  it.each([undefined, "", 5])("asks for the address, not %j", async (email) => {
    const res = await answer(await postInvite(json({ email })));

    expect(res).toEqual({ status: 400, body: { error: "Email is required" } });
  });
});

describe("password and sign-up routes", () => {
  const reset = {
    token: "t",
    email: "u@example.com",
    password: "a-long-password-1",
  };

  it.each([123, ["t"], {}, true])(
    "refuse the reset token %j",
    async (token) => {
      const res = await resetPassword(json({ ...reset, token }));

      expect(res.status).toBe(400);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it("keeps the sentences of the reset form", async () => {
    expect((await answer(await resetPassword(json({})))).body.error).toBe(
      "Token, email, and password are required",
    );
    expect(
      (await answer(await resetPassword(json({ ...reset, password: "x" }))))
        .body.error,
    ).toBe("Password must be at least 12 characters");
  });

  it("refuses a NUL character in the address", async () => {
    const res = await resetPassword(
      json({ ...reset, email: `u${NUL}@example.com` }),
    );

    expect(res.status).toBe(400);
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it.each(["firstname", "lastname", "organization"])(
    "refuses a NUL character in %s",
    async (field) => {
      process.env.ALLOW_PUBLIC_SIGNUP = "true";
      const body = {
        firstname: "A",
        lastname: "B",
        email: "a@example.com",
        organization: "Org",
        username: "newadmin",
        password: "a-long-password-1",
        [field]: `x${NUL}`,
      };

      const first = await register(json(body));
      const second = await setup(json(body));
      delete process.env.ALLOW_PUBLIC_SIGNUP;

      expect(first.status).toBe(400);
      expect(second.status).toBe(400);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    },
  );

  it("answer 400 to a body that is not JSON", async () => {
    process.env.ALLOW_PUBLIC_SIGNUP = "true";
    for (const route of [register, setup, resetPassword, setPassword]) {
      const res = await route(raw("not json"));
      expect(res.status, route.toString().slice(0, 40)).toBe(400);
    }
    delete process.env.ALLOW_PUBLIC_SIGNUP;
  });
});

describe("PATCH admin/users/[id]/permissions", () => {
  it.each([
    [{ isadmin: "true", canrequest: true }, "isadmin must be true or false"],
    [{ isadmin: null, canrequest: true }, "isadmin must be true or false"],
    [{ canrequest: 0, isadmin: true }, "canrequest must be true or false"],
  ])("refuses %j", async (body, error) => {
    const res = await answer(
      await patchPermissions(json(body, "PATCH"), params),
    );

    expect(res).toEqual({ status: 400, body: { error } });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it("saves one flag as the settings page sends it", async () => {
    vi.mocked(prisma.user.findFirst).mockResolvedValue({
      userid: ID,
    } as never);
    vi.mocked(prisma.user.update).mockResolvedValue({ userid: ID } as never);

    const res = await patchPermissions(
      json({ canrequest: false }, "PATCH"),
      params,
    );

    expect(res!.status).toBe(200);
  });
});

describe("SCIM Users", () => {
  const long = "x".repeat(256);
  const patch = (operation: Record<string, unknown>) =>
    patchScimUser(json({ Operations: [operation] }, "PATCH"), params);

  beforeEach(() => {
    vi.mocked(prisma.user.findFirst).mockResolvedValue(null);
  });

  it.each([
    { emails: "a@example.com" },
    { emails: ["a@example.com"] },
    { emails: [{ value: 5 }] },
    { emails: { value: "a@example.com" } },
    { emails: [{ value: `a${NUL}@example.com` }] },
    { userName: `a${NUL}` },
    { name: { givenName: `a${NUL}` } },
    { name: { familyName: `a${NUL}` } },
    { externalId: long },
    { externalId: `a${NUL}` },
  ])("refuses to create or replace with %j", async (change) => {
    const body = { userName: "new.user", ...change };

    const created = await createScimUser(json(body));
    const replaced = await replaceScimUser(json(body, "PUT"), params);

    expect(created.status).toBe(400);
    expect(replaced.status).toBe(400);
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });

  it.each([
    { path: "userName", value: `a${NUL}` },
    { path: "name.givenName", value: `a${NUL}` },
    { path: "externalId", value: long },
    { path: "emails", value: [{ value: 5 }] },
    { path: 'emails[type eq "work"].value', value: `a${NUL}@example.com` },
    { value: { externalId: long } },
  ])("refuses the patch %j", async (operation) => {
    vi.mocked(prisma.user.findFirst).mockResolvedValue({
      userid: ID,
      isActive: true,
    } as never);

    const res = await patch({ op: "replace", ...operation });

    expect(res.status).toBe(400);
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it("answers 400 to a body that is not JSON", async () => {
    expect((await createScimUser(raw("{"))).status).toBe(400);
    expect((await replaceScimUser(raw("{", "PUT"), params)).status).toBe(400);
    expect((await patchScimUser(raw("{", "PATCH"), params)).status).toBe(400);
  });

  it.each([
    undefined,
    null,
    [],
    [{ primary: true, type: "work", value: "a@example.com" }],
    [{ value: "a@example.com", type: "work", display: "A" }],
    [{ type: "work" }],
  ])("accepts the emails %j", async (emails) => {
    vi.mocked(prisma.user.findFirst).mockResolvedValue({
      userid: ID,
    } as never);

    const res = await createScimUser(json({ userName: "new.user", emails }));

    // Past validation: the account already exists.
    expect(res.status).toBe(409);
  });
});

describe("POST admin/settings/freshdesk/test", () => {
  it.each(["evil.example.com/x", "a b", "a#"])(
    "refuses the domain %j",
    async (domain) => {
      const res = await answer(
        await testFreshdesk(json({ domain, apiKey: "k" })),
      );

      expect(res).toEqual({
        status: 400,
        body: { error: "Invalid Freshdesk domain" },
      });
    },
  );
});
