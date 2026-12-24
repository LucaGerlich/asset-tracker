import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/lib/prisma");

import prisma from "@/lib/prisma";
import { customFieldValueError, saveCustomFields } from "@/lib/custom-fields";
import { CustomFieldError } from "@/lib/errors";

const mockPrisma = vi.mocked(prisma, true);

const ORG = "org-uuid-001";
const ENTITY = "44444444-4444-4444-8444-444444444444";

const definition = (
  id: string,
  name: string,
  fieldType: string,
  extra: Record<string, unknown> = {},
) => ({
  id,
  name,
  fieldType,
  options: null,
  isRequired: false,
  displayOrder: 0,
  ...extra,
});

describe("customFieldValueError", () => {
  it.each([
    ["number", "12.5"],
    ["number", "-3"],
    ["date", "2026-02-28"],
    ["checkbox", "true"],
    ["checkbox", "false"],
    ["url", "https://example.com/a"],
    ["email", "someone@example.com"],
    ["color", "#aabbcc"],
    ["text", "x".repeat(500)],
    ["textarea", "x".repeat(5000)],
  ])("accepts a %s value %s", (fieldType, value) => {
    expect(customFieldValueError({ fieldType, options: null }, value)).toBe(
      null,
    );
  });

  it.each([
    ["number", "twelve"],
    ["number", "Infinity"],
    ["date", "2026-02-30"],
    ["date", "28.02.2026"],
    ["checkbox", "yes"],
    ["url", "javascript:alert(1)"],
    ["url", "example"],
    ["email", "someone"],
    ["color", "red"],
    ["text", "x".repeat(501)],
    ["textarea", "x".repeat(5001)],
  ])("refuses a %s value %s", (fieldType, value) => {
    expect(
      customFieldValueError({ fieldType, options: null }, value),
    ).toBeTruthy();
  });

  it("checks a select value against its options", () => {
    const field = { fieldType: "select", options: '["Red","Blue"]' };
    expect(customFieldValueError(field, "Red")).toBe(null);
    expect(customFieldValueError(field, "Green")).toBeTruthy();
  });

  it("checks every part of a multiselect value", () => {
    const field = { fieldType: "multiselect", options: "A,B" };
    expect(customFieldValueError(field, "A, B")).toBe(null);
    expect(customFieldValueError(field, "A, C")).toBeTruthy();
  });
});

describe("saveCustomFields", () => {
  const save = (
    values: Record<string, string | null>,
    requireAll = true,
  ): ReturnType<typeof saveCustomFields> =>
    saveCustomFields(prisma, {
      orgId: ORG,
      entityType: "asset",
      entityId: ENTITY,
      values,
      requireAll,
    });

  const refusal = async (
    promise: Promise<unknown>,
  ): Promise<CustomFieldError> => {
    const error = await promise.then(
      () => null,
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(CustomFieldError);
    return error as CustomFieldError;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    mockPrisma.custom_field_definitions.findMany.mockResolvedValue([
      definition("centre", "Cost centre", "text", { isRequired: true }),
      definition("count", "Count", "number"),
      definition("flag", "Checked", "checkbox", { isRequired: true }),
    ] as never);
    mockPrisma.custom_field_values.findMany.mockResolvedValue([]);
  });

  it("reads the definitions of the organization and kind only", async () => {
    await save({ centre: "CC-1" });

    expect(mockPrisma.custom_field_definitions.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { organizationId: ORG, entityType: "asset", isActive: true },
      }),
    );
  });

  it("names every field that is missing or wrong and writes nothing", async () => {
    const error = await refusal(save({ count: "many" }));

    expect(error.fields).toEqual({
      centre: "Cost centre is required.",
      count: "Count must be a number.",
    });
    expect(error.message).toBe(
      "Cost centre is required. Count must be a number.",
    );
    expect(mockPrisma.custom_field_values.upsert).not.toHaveBeenCalled();
  });

  it("does not require a checkbox to be ticked", async () => {
    await expect(save({ centre: "CC-1" })).resolves.toBeDefined();
  });

  it("accepts a required field that already has a value", async () => {
    mockPrisma.custom_field_values.findMany.mockResolvedValue([
      { fieldId: "centre", value: "CC-1" },
    ] as never);

    await expect(save({})).resolves.toBeDefined();
    expect(mockPrisma.custom_field_values.upsert).not.toHaveBeenCalled();
  });

  it("refuses to empty a required field", async () => {
    mockPrisma.custom_field_values.findMany.mockResolvedValue([
      { fieldId: "centre", value: "CC-1" },
    ] as never);

    await refusal(save({ centre: "  " }));
  });

  it("leaves a stored value that no longer fits its type", async () => {
    mockPrisma.custom_field_values.findMany.mockResolvedValue([
      { fieldId: "centre", value: "CC-1" },
      { fieldId: "count", value: "about ten" },
    ] as never);

    await expect(
      save({ centre: "CC-1", count: "about ten" }),
    ).resolves.toBeDefined();
  });

  it("stores a trimmed value and an empty field as none", async () => {
    await save({ centre: " CC-2 ", count: "" });

    expect(
      mockPrisma.custom_field_values.upsert.mock.calls.map(
        ([args]) => args.create.value,
      ),
    ).toEqual(["CC-2", null]);
  });

  it("refuses a field that is not one of the organization's", async () => {
    await refusal(save({ centre: "CC-1", other: "x" }));
  });

  it("only checks the sent fields when not every field is required", async () => {
    await expect(save({ count: "3" }, false)).resolves.toBeDefined();
  });
});
