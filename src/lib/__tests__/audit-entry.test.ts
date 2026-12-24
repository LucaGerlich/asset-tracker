import { describe, it, expect } from "vitest";
import { auditEntryAsset } from "@/lib/audit-entry";

const entry = {
  assetName: "Old name",
  assetTag: "T-1",
  asset: { assetname: "New name", assettag: "T-2" },
};

describe("auditEntryAsset", () => {
  it("keeps name and tag of a deleted asset", () => {
    expect(auditEntryAsset({ ...entry, asset: null }, "active")).toEqual({
      name: "Old name",
      tag: "T-1",
    });
  });

  it("shows a completed campaign as it was", () => {
    expect(auditEntryAsset(entry, "completed").name).toBe("Old name");
    expect(auditEntryAsset(entry, "active").name).toBe("New name");
  });

  it("falls back to the asset for entries without a copy", () => {
    expect(
      auditEntryAsset(
        { ...entry, assetName: null, assetTag: null },
        "completed",
      ),
    ).toEqual({ name: "New name", tag: "T-2" });
  });
});
