import { describe, it, expect } from "vitest";
import {
  CUSTOM_FIELDS_EDITABLE_HEADER,
  editableHeaderValue,
  isEditableFromHeader,
} from "@/lib/custom-fields-editable";

describe("custom field editability header", () => {
  it("uses one header name for the route and the form section", () => {
    expect(CUSTOM_FIELDS_EDITABLE_HEADER).toBe("X-Custom-Fields-Editable");
  });

  it("encodes the answer as 1 or 0", () => {
    expect(editableHeaderValue(true)).toBe("1");
    expect(editableHeaderValue(false)).toBe("0");
  });

  it.each([
    ["1", true],
    ["0", false],
    [null, true],
    ["", true],
    ["no", true],
  ])("reads %j as editable=%s", (value, expected) => {
    expect(isEditableFromHeader(value)).toBe(expected);
  });
});
