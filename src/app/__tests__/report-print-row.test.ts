import { describe, expect, it } from "vitest";
import { printRow } from "@/app/reports/ui/print-row";

describe("printRow", () => {
  it("shows markup in a value as text", () => {
    expect(printRow(['<a href="x">Dock</a>', "R&D"])).toBe(
      "<tr><td>&lt;a href=&quot;x&quot;&gt;Dock&lt;/a&gt;</td><td>R&amp;D</td></tr>",
    );
  });
});
