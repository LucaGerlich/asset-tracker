import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const source = readFileSync(
  path.resolve(__dirname, "../CustomFieldsSection.tsx"),
  "utf8",
);

describe("CustomFieldsSection editability", () => {
  it("reads the editable header from the values response", () => {
    expect(source).toContain("CUSTOM_FIELDS_EDITABLE_HEADER");
    expect(source).toContain("isEditableFromHeader(");
  });

  it("starts editable and falls back to the read-only branch when told to", () => {
    expect(source).toMatch(/\[editable, setEditable\] = useState\(true\)/);
    expect(source).toMatch(/if \(readOnly \|\| !editable\) \{/);
  });
});
