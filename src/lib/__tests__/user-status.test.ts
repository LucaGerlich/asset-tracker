import { describe, it, expect } from "vitest";
import {
  assignableUsers,
  hasExpired,
  isDirectoryLinked,
  matchesStatusFilter,
  parseStatusFilter,
  resolveUserRole,
} from "@/lib/user-status";

describe("user status helpers", () => {
  it("labels a user without admin and request rights as requests off", () => {
    expect(resolveUserRole({ isadmin: false, canrequest: false })).toBe(
      "requests-off",
    );
    expect(resolveUserRole({ isadmin: false, canrequest: true })).toBe(
      "requester",
    );
    expect(resolveUserRole({ isadmin: true, canrequest: false })).toBe("admin");
  });

  it("filters by active, inactive and all, treating a missing flag as active", () => {
    const users = [{ isActive: true }, { isActive: false }, {}];
    const count = (f: "all" | "active" | "inactive") =>
      users.filter((u) => matchesStatusFilter(u, f)).length;

    expect(count("active")).toBe(2);
    expect(count("inactive")).toBe(1);
    expect(count("all")).toBe(3);
  });

  it("defaults an unknown status filter to active", () => {
    expect(parseStatusFilter(undefined)).toBe("active");
    expect(parseStatusFilter("bogus")).toBe("active");
    expect(parseStatusFilter("inactive")).toBe("inactive");
    expect(parseStatusFilter("all")).toBe("all");
  });

  it("detects a directory link by SCIM provider or LDAP DN", () => {
    expect(isDirectoryLinked({ scimProviderId: "okta" })).toBe(true);
    expect(isDirectoryLinked({ ldapDN: "cn=a,dc=b" })).toBe(true);
    expect(isDirectoryLinked({ scimProviderId: null, ldapDN: null })).toBe(
      false,
    );
  });

  it("knows whether an access expiry has passed", () => {
    const now = new Date("2026-12-04T10:00:00Z");
    expect(hasExpired("2026-12-03T10:00:00Z", now)).toBe(true);
    expect(hasExpired("2026-12-05T10:00:00Z", now)).toBe(false);
    expect(hasExpired(null, now)).toBe(false);
  });
});

describe("assignableUsers", () => {
  const people = [
    { userid: "a", isActive: true },
    { userid: "b", isActive: false },
    { userid: "c" },
  ];

  it("offers active people only", () => {
    expect(assignableUsers(people).map((u) => u.userid)).toEqual(["a", "c"]);
  });

  it("keeps the current holder in the list when deactivated", () => {
    expect(assignableUsers(people, "b").map((u) => u.userid)).toEqual([
      "a",
      "b",
      "c",
    ]);
  });
});
