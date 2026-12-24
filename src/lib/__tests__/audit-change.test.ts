import { describe, expect, it } from "vitest";
import { changeSides } from "@/lib/audit-change";
import { diffWithCustomFields } from "@/lib/audit-log";

describe("changeSides", () => {
  it("returns from and to of a change object", () => {
    expect(changeSides({ from: "a", to: "b" })).toEqual({
      from: "a",
      to: "b",
    });
  });

  it("keeps null and number values", () => {
    expect(changeSides({ from: null, to: 5 })).toEqual({ from: null, to: 5 });
  });

  it("leaves a missing side undefined", () => {
    expect(changeSides({ to: "b" })).toEqual({ from: undefined, to: "b" });
  });

  it("uses a redacted string for both sides", () => {
    expect(changeSides("[redacted]")).toEqual({
      from: "[redacted]",
      to: "[redacted]",
    });
  });

  it("uses null for both sides", () => {
    expect(changeSides(null)).toEqual({ from: null, to: null });
  });

  it("uses an array for both sides", () => {
    expect(changeSides(["x"])).toEqual({ from: ["x"], to: ["x"] });
  });
});

describe("custom fields that share a name", () => {
  it("are each recorded", () => {
    const result = diffWithCustomFields({}, {}, [
      { fieldId: "f1", name: "Note", from: "a1", to: "a2" },
      { fieldId: "f2", name: "Note", from: "b1", to: "b2" },
      { fieldId: "f3", name: "Note", from: "c1", to: "c2" },
    ]);

    expect(Object.values(result.customFields ?? {})).toEqual([
      "f1",
      "f2",
      "f3",
    ]);
    expect(Object.keys(result.changes)).toHaveLength(3);
  });
});
