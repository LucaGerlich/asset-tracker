import { describe, it, expect } from "vitest";
import type { Permission } from "@/lib/rbac";
import { restrictedSearchFields } from "@/lib/search-fields";

describe("restrictedSearchFields", () => {
  it("closes the holder address to someone who may only view licences", () => {
    expect(
      restrictedSearchFields(new Set<Permission>(["license:view"])),
    ).toEqual(["licensedtoemail"]);
  });

  it.each(["user:view", "license:assign"] as const)(
    "opens it with %s",
    (permission) => {
      expect(restrictedSearchFields(new Set<Permission>([permission]))).toEqual(
        [],
      );
    },
  );
});
