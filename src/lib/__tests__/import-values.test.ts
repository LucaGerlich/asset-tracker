import { describe, expect, it } from "vitest";
import { readColumn, type ValueKind } from "@/lib/import-values";

const read = (kind: ValueKind, ...cells: string[]) => readColumn(kind, cells);
const values = (kind: ValueKind, ...cells: string[]) =>
  read(kind, ...cells).map((cell) => ("value" in cell ? cell.value : cell));
const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

describe("over-long cells", () => {
  it.each(["money", "integer", "date", "boolean"] as const)(
    "refuses them as %s at once, with a short message",
    (kind) => {
      const started = performance.now();
      const [cell] = read(kind, `1${" ".repeat(200_000)}x`);
      expect(performance.now() - started).toBeLessThan(200);
      expect("error" in cell && cell.error.length).toBeLessThan(200);
    },
  );
});

describe("money", () => {
  it.each([
    ["1299.99", 1299.99],
    ["1299,99", 1299.99],
    ["1.299,99", 1299.99],
    ["1,299.99", 1299.99],
    ["12,50 €", 12.5],
    ["€ 12,50", 12.5],
    ["USD 7", 7],
    ["1.299.000", 1299000],
    ["2.450,00", 2450],
    ["1299", 1299],
  ])("reads %s", (cell, expected) => {
    expect(values("money", cell)).toEqual([expected]);
  });

  it.each(["abc", "12,5,0", "-3", "1,2345", "0.125", "100000000"])(
    "refuses %s",
    (cell) => {
      expect(read("money", cell)[0]).toHaveProperty("error");
    },
  );

  it.each(["1.299", "1,299"])("does not guess %s", (cell) => {
    expect(read("money", "5", cell)[1]).toHaveProperty("ambiguous", true);
  });

  it("reads an ambiguous value the way the column is written", () => {
    expect(values("money", "1.299", "12,50")).toEqual([1299, 12.5]);
    expect(values("money", "1,299", "12.50")).toEqual([1299, 12.5]);
  });

  it("does not settle a column that is written both ways", () => {
    expect(read("money", "1.299", "12,50", "12.50")[0]).toHaveProperty(
      "ambiguous",
      true,
    );
  });

  it("leaves an empty cell empty", () => {
    expect(values("money", "")).toEqual([null]);
  });
});

describe("integer", () => {
  it("reads whole numbers", () => {
    expect(values("integer", "10", "0")).toEqual([10, 0]);
  });

  it.each(["1,5", "10 pcs", "-1", "3000000000"])("refuses %s", (cell) => {
    expect(read("integer", cell)[0]).toHaveProperty("error");
  });

  it("does not guess 1.000", () => {
    expect(read("integer", "1.000")[0]).toHaveProperty("ambiguous", true);
  });
});

describe("date", () => {
  it.each([
    ["2025-02-01", "2025-02-01"],
    ["2025-02-01T00:00:00.000Z", "2025-02-01"],
    ["01.02.2025", "2025-02-01"],
    ["1.2.2025", "2025-02-01"],
    ["31.12.2025", "2025-12-31"],
    ["13/04/2025", "2025-04-13"],
    ["04/13/2025", "2025-04-13"],
    ["04/04/2025", "2025-04-04"],
  ])("reads %s as UTC midnight", (cell, expected) => {
    expect(values("date", cell)).toEqual([day(expected)]);
  });

  it.each(["31.02.2025", "2025-13-01", "01.02.25", "March 3", "45000"])(
    "refuses %s",
    (cell) => {
      expect(read("date", cell)[0]).toHaveProperty("error");
    },
  );

  it("does not guess 03/04/2025", () => {
    expect(read("date", "2025-01-01", "03/04/2025")[1]).toHaveProperty(
      "ambiguous",
      true,
    );
  });

  it("reads a slash date the way the column is written", () => {
    expect(values("date", "03/04/2025", "13/04/2025")[0]).toEqual(
      day("2025-04-03"),
    );
    expect(values("date", "03/04/2025", "04/13/2025")[0]).toEqual(
      day("2025-03-04"),
    );
  });
});

describe("boolean", () => {
  it.each(["true", "Yes", "JA", "1", "wahr"])("reads %s as true", (cell) => {
    expect(values("boolean", cell)).toEqual([true]);
  });

  it.each(["false", "no", "Nein", "0", "falsch"])(
    "reads %s as false",
    (cell) => {
      expect(values("boolean", cell)).toEqual([false]);
    },
  );

  it("refuses anything else", () => {
    expect(read("boolean", "maybe")[0]).toHaveProperty("error");
  });
});
