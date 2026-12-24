import { describe, it, expect, vi, afterEach } from "vitest";

/** The sync reuses and creates catalogue records of its own organization. */

vi.mock("@/lib/prisma");
vi.mock("@/lib/logger");
vi.mock("@/lib/tenant-limits", () => ({ withCapacity: vi.fn() }));

import prisma from "@/lib/prisma";
import { syncIntuneDevices } from "@/lib/integrations/intune";

const mockPrisma = vi.mocked(prisma, true);
const ORG = "org-uuid-001";

afterEach(() => vi.unstubAllGlobals());

describe("syncIntuneDevices catalogue records", () => {
  it("looks up and creates them within the organization", async () => {
    mockPrisma.system_settings.findMany.mockResolvedValue([
      { settingKey: "intune.enabled", settingValue: "true" },
    ] as never);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        Response.json(
          url.includes("oauth2")
            ? { access_token: "token" }
            : {
                value: [
                  {
                    id: "device-1",
                    deviceName: "Laptop",
                    serialNumber: "S1",
                    manufacturer: "Lenovo",
                    model: "T14",
                    operatingSystem: "Windows",
                  },
                ],
              },
        ),
      ),
    );
    mockPrisma.manufacturer.create.mockResolvedValue({
      manufacturerid: "m-1",
    } as never);
    mockPrisma.model.create.mockResolvedValue({ modelid: "mo-1" } as never);
    mockPrisma.assetCategoryType.create.mockResolvedValue({
      assetcategorytypeid: "c-1",
    } as never);

    await syncIntuneDevices(ORG, "user-1");

    for (const table of [
      mockPrisma.manufacturer,
      mockPrisma.model,
      mockPrisma.assetCategoryType,
    ]) {
      expect(table.findFirst.mock.calls[0][0]?.where).toMatchObject({
        organizationId: ORG,
      });
      expect(table.create.mock.calls[0][0]?.data).toMatchObject({
        organizationId: ORG,
      });
    }
  });
});
