import { describe, expect, it } from "vitest";
import { Prisma } from "@prisma/client";
import ExcelJS from "exceljs";
import { generateCSV, generateXLSX } from "@/lib/export";
import {
  csvField,
  exportText,
  neutraliseFormula,
  readCsvText,
} from "@/lib/export-values";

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
    expect(csvField(new Date("2026-03-04T10:20:30.000Z"))).toBe("2026-03-04");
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
    ["\t=1+1", "' =1+1"],
    ["  =1", "'  =1"],
    ["\n=1", `"\n'=1"`],
    ["＝1", "'＝1"],
    ["＋1", "'＋1"],
    ["－1", "'－1"],
    ["＠x", "'＠x"],
    ["\r=1+1", "'=1+1"],
  ])("neutralises the formula-like value %j", (value, expected) => {
    expect(csvField(value)).toBe(expected);
  });

  // German Excel splits a double-clicked CSV at semicolons, not at commas.
  it.each([
    ["foo;=1+1", "foo;'=1+1"],
    ["foo; =1+1", "foo;' =1+1"],
    ["foo;;@x", "foo;;'@x"],
    ['foo;"=1+1', `"foo;'""=1+1"`],
    ["a\n=1+1", `"a\n'=1+1"`],
    ["plain; text", "plain; text"],
  ])("neutralises a formula after a separator in %j", (value, expected) => {
    expect(csvField(value)).toBe(expected);
  });

  it.each([
    "=1+1",
    "'=typed",
    "foo;=1+1",
    "foo;''-1",
    "- a\n- b",
    'Monitor 27"; black',
    "it's; 'quoted'",
  ])("reads %j back unchanged", (value) => {
    expect(readCsvText(neutraliseFormula(value))).toBe(value);
  });

  it("does not prefix numbers or Decimals", () => {
    expect(csvField(-5)).toBe("-5");
    expect(csvField(new Prisma.Decimal("-5.00"))).toBe("-5");
  });

  it("serialises plain objects as JSON and neutralises them as text", () => {
    expect(csvField({ a: 1 })).toBe('"{""a"":1}"');
  });
});

describe("exportText", () => {
  it("writes Decimal values as plain decimal text", () => {
    expect(exportText(new Prisma.Decimal("10.10"))).toBe("10.1");
  });

  it("never uses exponent notation for Decimal values", () => {
    expect(exportText(new Prisma.Decimal("1e-9"))).toBe("0.000000001");
    expect(exportText(new Prisma.Decimal("1e22"))).toBe(
      "10000000000000000000000",
    );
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

describe("generateXLSX", () => {
  it("writes Decimal and number values as numeric cells", async () => {
    const buffer = await generateXLSX(
      [{ name: "Dock", price: new Prisma.Decimal("99.90"), qty: 3 }],
      [
        { key: "name", header: "Name" },
        { key: "price", header: "Price" },
        { key: "qty", header: "Qty" },
      ],
    );
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer.buffer as ArrayBuffer);
    const row = workbook.worksheets[0].getRow(2);
    expect(row.getCell(1).value).toBe("Dock");
    expect(row.getCell(2).value).toBe(99.9);
    expect(row.getCell(3).value).toBe(3);
  });
});
