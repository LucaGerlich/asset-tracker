import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ReactElement, ReactNode } from "react";

vi.mock("@/lib/prisma");
vi.mock("@/components/ReturnItemButton", () => ({
  default: function ReturnItemButton() {
    return null;
  },
}));

import { ReturnHeldItem } from "@/components/ReturnHeldItem";
import { LicenceHolders } from "@/app/licences/[id]/ui/LicenceHolders";
import prisma from "@/lib/prisma";

const mockPrisma = vi.mocked(prisma, true);

/** All text and component names in a returned element tree. */
function contentOf(tree: ReactNode): string {
  if (Array.isArray(tree)) return tree.map(contentOf).join("");
  if (typeof tree === "string" || typeof tree === "number") return `${tree}`;
  if (!tree || typeof tree !== "object" || !("props" in tree)) return "";
  const element = tree as ReactElement<{ children?: ReactNode }>;
  const name = typeof element.type === "function" ? element.type.name : "";
  return `${name}|${contentOf(element.props.children)}`;
}

const props = {
  entityType: "accessory",
  entityId: "acc-1",
  entityName: "Dock",
  userId: "user-1",
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("the Return button on an item page", () => {
  it("is offered to the person who holds the item", async () => {
    mockPrisma.userAccessoires.findFirst.mockResolvedValue({
      userid: "user-1",
    } as never);
    expect(contentOf(await ReturnHeldItem(props))).toContain(
      "ReturnItemButton",
    );
  });

  it("is not offered to anyone else", async () => {
    mockPrisma.userAccessoires.findFirst.mockResolvedValue(null);
    expect(await ReturnHeldItem(props)).toBeNull();
  });
});

describe("licence holders", () => {
  const ada = { userid: "u-1", firstname: "Ada", lastname: "Byron" };
  const alan = { userid: "u-2", firstname: "Alan", lastname: "Turing" };

  it("names the assigned user and the seat holders once each", async () => {
    mockPrisma.licence.findUnique.mockResolvedValue({
      user: ada,
      seatAssignments: [{ user: ada }, { user: alan }],
    } as never);
    const content = contentOf(await LicenceHolders({ licenceId: "lic-1" }));
    expect(content.match(/Ada/g)).toHaveLength(1);
    expect(content).toContain("Alan");
  });

  it("says so when nobody holds the licence", async () => {
    mockPrisma.licence.findUnique.mockResolvedValue({
      user: null,
      seatAssignments: [],
    } as never);
    expect(contentOf(await LicenceHolders({ licenceId: "lic-1" }))).toContain(
      "Nobody holds this licence.",
    );
  });
});
