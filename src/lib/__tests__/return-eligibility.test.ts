import { describe, it, expect } from "vitest";
import {
  canRequestReturn,
  requestDisplayStatus,
} from "@/lib/return-eligibility";

describe("canRequestReturn", () => {
  it("allows an approved, non-consumable request that carries an entityId", () => {
    expect(
      canRequestReturn({
        status: "approved",
        entityType: "asset",
        entityId: "a1",
      }),
    ).toBe(true);
  });

  it("rejects a request without entityId (POST /api/requests would 400)", () => {
    expect(
      canRequestReturn({
        status: "approved",
        entityType: "asset",
        entityId: undefined,
      }),
    ).toBe(false);
  });

  it("rejects consumables and non-approved requests", () => {
    expect(
      canRequestReturn({
        status: "approved",
        entityType: "consumable",
        entityId: "c1",
      }),
    ).toBe(false);
    expect(
      canRequestReturn({
        status: "pending",
        entityType: "asset",
        entityId: "a1",
      }),
    ).toBe(false);
  });
});

describe("requestDisplayStatus", () => {
  const loan = {
    status: "approved",
    entityType: "asset",
    endDate: "2020-02-01T00:00:00.000Z",
  };

  it("calls an approved loan past its end date overdue", () => {
    expect(requestDisplayStatus(loan)).toBe("overdue");
  });

  it("keeps the stored status otherwise", () => {
    expect(requestDisplayStatus({ ...loan, endDate: null })).toBe("approved");
    expect(
      requestDisplayStatus({ ...loan, endDate: new Date().toISOString() }),
    ).toBe("approved");
    expect(requestDisplayStatus({ ...loan, status: "return_pending" })).toBe(
      "return_pending",
    );
  });

  it("never calls a consumable overdue: nothing comes back", () => {
    expect(requestDisplayStatus({ ...loan, entityType: "consumable" })).toBe(
      "approved",
    );
  });
});

describe("canRequestReturn for a reservation", () => {
  it("never offers Return: a booking hands nothing out", () => {
    expect(
      canRequestReturn({
        source: "reservation",
        status: "approved",
        entityType: "asset",
        entityId: "a1",
      }),
    ).toBe(false);
  });
});
