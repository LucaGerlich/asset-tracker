import { describe, expect, it } from "vitest";
import { isSelfRegistrationOpen } from "@/lib/self-registration";

describe("isSelfRegistrationOpen", () => {
  it("keeps sign-up open outside cloud mode unless the value is false", () => {
    expect(isSelfRegistrationOpen(undefined, false)).toBe(true);
    expect(isSelfRegistrationOpen(null, false)).toBe(true);
    expect(isSelfRegistrationOpen("true", false)).toBe(true);
    expect(isSelfRegistrationOpen("false", false)).toBe(false);
  });

  it("keeps sign-up closed in cloud mode unless the value is true", () => {
    expect(isSelfRegistrationOpen(undefined, true)).toBe(false);
    expect(isSelfRegistrationOpen(null, true)).toBe(false);
    expect(isSelfRegistrationOpen("false", true)).toBe(false);
    expect(isSelfRegistrationOpen("true", true)).toBe(true);
  });
});
