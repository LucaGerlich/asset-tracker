import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Prisma } from "@prisma/client";

vi.mock("@/lib/prisma");

import { seedOrgDefaults } from "@/lib/org-defaults";
import { DEFAULT_LABEL_LAYOUT } from "@/lib/label-renderer";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);

const ORG_ID = "org-uuid-001";

beforeEach(() => {
  vi.clearAllMocks();
});

describe("seedOrgDefaults", () => {
  it("seeds status types and the four category lists", async () => {
    await seedOrgDefaults(ORG_ID);

    for (const model of [
      mockPrisma.statusType,
      mockPrisma.assetCategoryType,
      mockPrisma.accessorieCategoryType,
      mockPrisma.consumableCategoryType,
      mockPrisma.licenceCategoryType,
    ]) {
      expect(model.createMany).toHaveBeenCalledTimes(1);
    }
  });

  it("creates one default label template for the new organization", async () => {
    await seedOrgDefaults(ORG_ID);

    expect(mockPrisma.label_templates.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.label_templates.create).toHaveBeenCalledWith({
      data: {
        name: "Standard label",
        width: 2,
        height: 1,
        layout: DEFAULT_LABEL_LAYOUT,
        includeQR: true,
        includeLogo: false,
        fields: JSON.stringify(["assetName", "assetTag", "serialNumber"]),
        isDefault: true,
        organizationId: ORG_ID,
        updatedAt: expect.any(Date),
      },
    });
  });

  it("writes through the transaction client it is given", async () => {
    const model = () => ({
      createMany: vi.fn().mockResolvedValue({ count: 0 }),
    });
    const tx = {
      statusType: model(),
      assetCategoryType: model(),
      accessorieCategoryType: model(),
      consumableCategoryType: model(),
      licenceCategoryType: model(),
      label_templates: { create: vi.fn().mockResolvedValue({}) },
    };

    await seedOrgDefaults(ORG_ID, tx as unknown as Prisma.TransactionClient);

    expect(tx.statusType.createMany).toHaveBeenCalledTimes(1);
    expect(tx.label_templates.create).toHaveBeenCalledTimes(1);
    expect(mockPrisma.statusType.createMany).not.toHaveBeenCalled();
    expect(mockPrisma.label_templates.create).not.toHaveBeenCalled();
  });
});
