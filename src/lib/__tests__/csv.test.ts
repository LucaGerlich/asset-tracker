import { describe, expect, it } from "vitest";
import { CsvError, decodeCsv, parseCsv } from "@/lib/csv";
import { csvField, csvLine } from "@/lib/export-values";

const bytes = (...values: number[]) => new Uint8Array(values);
const utf8 = (text: string) => new TextEncoder().encode(text);
const utf16 = (text: string, bigEndian: boolean) => {
  const little = Buffer.from(text, "utf16le");
  return new Uint8Array(bigEndian ? little.swap16() : little);
};

describe("decodeCsv", () => {
  it("reads UTF-8 with and without a byte order mark", () => {
    expect(decodeCsv(utf8("Büro €"))).toBe("Büro €");
    expect(decodeCsv(utf8("﻿Büro"))).toBe("Büro");
  });

  it("reads a Windows-1252 file as Windows-1252", () => {
    expect(decodeCsv(bytes(0x42, 0xfc, 0x72, 0x6f, 0x20, 0x80))).toBe("Büro €");
  });

  it.each([
    ["little endian", false],
    ["big endian", true],
  ])("reads UTF-16 %s", (_label, bigEndian) => {
    expect(decodeCsv(utf16("﻿a;Büro", bigEndian))).toBe("a;Büro");
    expect(decodeCsv(utf16("a;Büro", bigEndian))).toBe("a;Büro");
  });
});

describe("parseCsv", () => {
  it("keeps quotes and line breaks of quoted fields", () => {
    const table = parseCsv('name,notes\n"Monitor 27"" Dell","line1\nline2"\n');

    expect(table.headers).toEqual(["name", "notes"]);
    expect(table.rows).toEqual([
      { line: 2, cells: ['Monitor 27" Dell', "line1\nline2"] },
    ]);
  });

  it.each([
    ["a semicolon", "name;price\r\nA;1,50\r\n"],
    ["a tab", "name\tprice\nA\t1,50\n"],
    ["a semicolon, commas in the header quotes", '"name";"price"\nA;1,50'],
  ])("detects %s as the delimiter", (_label, text) => {
    expect(parseCsv(text).rows[0].cells).toEqual(["A", "1,50"]);
  });

  it("numbers rows as the file does, blank lines included", () => {
    const table = parseCsv("name\nA\n\nB\n,\n");

    expect(table.rows.map((row) => row.line)).toEqual([2, 4]);
  });

  it("reads a file with a single column", () => {
    expect(parseCsv("name\nA").rows).toEqual([{ line: 2, cells: ["A"] }]);
  });

  it("refuses a quote that is never closed and names the row", () => {
    expect(() => parseCsv('name\nA\n"B\nC')).toThrow(CsvError);
    expect(() => parseCsv('name\nA\n"B\nC')).toThrow(/row 3/);
  });

  it.each([
    "=SUM(A1)",
    "+49 69 1234",
    "-20 degrees",
    "@home",
    "'=quoted",
    'say "hi", twice',
    "two\nlines",
    "'plain",
  ])("reads back what the export writes for %j", (value) => {
    const text = csvLine(["value"]) + "\n" + csvLine([value]);

    expect(parseCsv(text).rows[0].cells).toEqual([value]);
  });
});

describe("csvLine", () => {
  it("joins fields written by csvField", () => {
    expect(csvLine(["a,b", '27"', "=1", null, 3])).toBe(
      ['"a,b"', '"27"""', "'=1", "", "3"].join(","),
    );
    expect(csvField("'=1")).toBe("''=1");
  });
});
