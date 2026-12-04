import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import { generateCSV } from "@/lib/export";
import { csvField, exportText } from "@/lib/export-values";

describe("csvField", () => {
  it("writes a Prisma Decimal as plain text without quotes", () => {
    expect(csvField(new Prisma.Decimal("1299.50"))).toBe("1299.5");
    expect(csvField(new Prisma.Decimal("-12.25"))).toBe("-12.25");
  });

  it("writes numbers and booleans without quotes", () => {
    expect(csvField(42)).toBe("42");
    expect(csvField(-3)).toBe("-3");
    expect(csvField(true)).toBe("true");
  });

  it("writes dates as ISO strings", () => {
    expect(csvField(new Date("2026-03-04T10:20:30.000Z"))).toBe(
      "2026-03-04T10:20:30.000Z",
    );
  });

  it("quotes a value with a comma", () => {
    expect(csvField("Lenovo, ThinkPad")).toBe('"Lenovo, ThinkPad"');
  });

  it("quotes and doubles embedded quotes", () => {
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
  });

  it("quotes a value with a line break", () => {
    expect(csvField("a\nb")).toBe('"a\nb"');
  });

  it("leaves plain text unquoted", () => {
    expect(csvField("Laptop")).toBe("Laptop");
  });

  it("writes null and undefined as empty", () => {
    expect(csvField(null)).toBe("");
    expect(csvField(undefined)).toBe("");
  });

  it.each([
    ["=SUM(A1)", "'=SUM(A1)"],
    ["+1", "'+1"],
    ["-1+2", "'-1+2"],
    ["@cmd", "'@cmd"],
    ["\t=1+1", " =1+1"],
    ["\r=1+1", "'=1+1"],
  ])("neutralises the formula-like value %j", (value, expected) => {
    expect(csvField(value)).toBe(expected);
  });

  it("serialises plain objects as JSON and neutralises them as text", () => {
    expect(csvField({ a: 1 })).toBe('"{""a"":1}"');
  });
});

describe("exportText", () => {
  it("uses toString for Decimal values", () => {
    expect(exportText(new Prisma.Decimal("10.10"))).toBe("10.1");
  });
});

describe("generateCSV", () => {
  it("does not quote Decimal cells and quotes only where needed", () => {
    const csv = generateCSV(
      [{ name: "Dock, USB-C", price: new Prisma.Decimal("99.90") }],
      [
        { key: "name", header: "Name" },
        { key: "price", header: "Price" },
      ],
    );
    expect(csv).toBe('Name,Price\n"Dock, USB-C",99.9');
  });
});
