import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { exportedTables } from "@/lib/organization-export/tables";

const doc = readFileSync(join(process.cwd(), "docs/DATA_EXPORT.md"), "utf8");

/** The lines of the table list: `name`, what it holds, omitted columns. */
const listed = new Map(
  [...doc.matchAll(/^\| `(\w+)`\s*\|[^|]*\|([^|]*)\|$/gm)].map(
    ([, table, omitted]) => [
      table,
      [...omitted.matchAll(/`(\w+)`/g)].map((match) => match[1]).sort(),
    ],
  ),
);

describe("docs/DATA_EXPORT.md", () => {
  it("lists exactly the exported tables", () => {
    expect([...listed.keys()].sort()).toEqual(
      exportedTables.map((table) => table.table).sort(),
    );
  });

  it("names the omitted columns of each table", () => {
    for (const { table, secret } of exportedTables) {
      expect(listed.get(table), table).toEqual([...(secret ?? [])].sort());
    }
  });
});
