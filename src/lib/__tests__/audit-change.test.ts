import { describe, expect, it } from "vitest";
import { changeSides } from "@/lib/audit-change";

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
