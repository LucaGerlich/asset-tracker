import { describe, it, expect } from "vitest";
import { READ_SCOPES, WRITE_SCOPES } from "@/app/admin/settings/ui/ApiKeysTab";
import { PERMISSIONS, RETIRED_PERMISSIONS } from "@/lib/rbac";

describe("offered permissions", () => {
  it("lets an API key be given every permission, and nothing else", () => {
    const offered = [...READ_SCOPES, ...WRITE_SCOPES].map((s) => s.value);

    expect([...offered].sort()).toEqual(Object.keys(PERMISSIONS).sort());
  });

  it.each([
    "user:edit",
    "user:delete",
    "org:manage",
    "settings:view",
    "settings:edit",
  ])("no longer offers %s, which no route checks", (permission) => {
    expect(PERMISSIONS).not.toHaveProperty([permission]);
    expect(RETIRED_PERMISSIONS).toContain(permission);
  });
});
