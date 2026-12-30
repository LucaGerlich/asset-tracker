import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/prisma");
vi.mock("@/lib/api-auth");
vi.mock("@/lib/logger");
const context = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/organization-context", () => ({
  getOrganizationContext: context.get,
  scopeToOrganization: vi.fn((where: object) => where),
}));
const storage = vi.hoisted(() => ({ upload: vi.fn() }));
vi.mock("@/lib/storage", () => ({
  getStorage: vi.fn(async () => storage),
  getOrgStorage: vi.fn(async () => storage),
}));
const sharpPipeline = vi.hoisted(() => ({
  resize: vi.fn().mockReturnThis(),
  webp: vi.fn().mockReturnThis(),
  toBuffer: vi.fn().mockResolvedValue(Buffer.from("thumb")),
}));
vi.mock("sharp", () => ({ default: () => sharpPipeline }));

import { POST as postAssetAttachment } from "@/app/api/asset/attachments/route";
import { POST as postAttachment } from "@/app/api/attachments/route";
import prisma from "@/lib/prisma";
import { requireApiAuth, requirePermission } from "@/lib/api-auth";

const mockPrisma = vi.mocked(prisma, true);
const ORG_ID = "3f6c1f0e-8b0a-4c63-9d1e-2f5a7c9b1a10";
const ENTITY_ID = "5a1d2c3b-4e5f-4a6b-8c7d-9e0f1a2b3c4d";
const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a];

const upload = (fields: Record<string, string>) => {
  const form = new FormData();
  form.set(
    "file",
    new File([new Uint8Array(PNG)], "photo.png", { type: "image/png" }),
  );
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return new NextRequest("http://localhost:3000/api/attachments", {
    method: "POST",
    body: form,
  });
};

const storedKeys = () =>
  storage.upload.mock.calls.map(([key]) => key as string).sort();

/** The original and both thumbnails, all named after one file. */
function expectNames(keys: string[], prefix: string) {
  const [original, gallery, list] = keys;
  expect(original).toMatch(new RegExp(`^${prefix}${UUID}\\.png$`));
  const stem = original.replace(/\.png$/, "");
  expect(gallery).toBe(`thumbs/${stem}_gallery.webp`);
  expect(list).toBe(`thumbs/${stem}_list.webp`);
}

beforeEach(() => {
  vi.clearAllMocks();
  context.get.mockResolvedValue({ organization: { id: ORG_ID } });
  vi.mocked(requireApiAuth).mockResolvedValue({ id: "u" } as never);
  vi.mocked(requirePermission).mockResolvedValue({ id: "u" } as never);
  mockPrisma.organizationStorageConfig.findUnique.mockResolvedValue({
    id: "cfg",
  } as never);
  mockPrisma.asset.findFirst.mockResolvedValue({ assetid: ENTITY_ID } as never);
  mockPrisma.accessories.findFirst.mockResolvedValue({
    accessorieid: ENTITY_ID,
  } as never);
});

describe("the name of an uploaded file", () => {
  it("starts with the organization id for an asset", async () => {
    const res = await postAssetAttachment(upload({ assetId: ENTITY_ID }));

    expect(res.status).toBe(201);
    expectNames(storedKeys(), `${ORG_ID}-`);
    const { data } = mockPrisma.asset_attachments.create.mock.calls[0][0];
    expect(data.filename).toBe(storedKeys()[0]);
    expect(data.thumbnailPath).toBe(storedKeys()[1]);
  });

  it("starts with the organization id for the other kinds", async () => {
    const res = await postAttachment(
      upload({ entityType: "accessory", entityId: ENTITY_ID }),
    );

    expect(res.status).toBe(201);
    expectNames(storedKeys(), `${ORG_ID}-`);
    const { data } = mockPrisma.accessory_attachments.create.mock.calls[0][0];
    expect(data.filename).toBe(storedKeys()[0]);
  });

  it.each([null, { organization: null }, { organization: { id: null } }])(
    "stays a plain id without an organization (%j)",
    async (ctx) => {
      context.get.mockResolvedValue(ctx);

      const res = await postAssetAttachment(upload({ assetId: ENTITY_ID }));

      expect(res.status).toBe(201);
      expectNames(storedKeys(), "");
    },
  );
});
