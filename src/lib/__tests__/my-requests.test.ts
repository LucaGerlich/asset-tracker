import { describe, it, expect } from "vitest";
import { canCancel, cancelCall, toMyRequestRows } from "@/lib/my-requests";

const request = {
  id: "req-1",
  entityType: "asset",
  entityId: "asset-1",
  entityName: "Laptop (A-1)",
  status: "approved",
  notes: null,
  quantity: 1,
  endDate: null,
  createdAt: "2031-05-02T00:00:00.000Z",
};

const reservation = {
  id: "res-1",
  assetId: "asset-1",
  status: "pending",
  notes: null,
  endDate: "2031-05-09T00:00:00.000Z",
  createdAt: "2031-05-03T00:00:00.000Z",
  asset: { assetname: "Laptop", assettag: "A-1" },
};

describe("toMyRequestRows", () => {
  it("lists requests and reservations, newest first", () => {
    const rows = toMyRequestRows([request], [reservation]);

    // A reservation of an asset the person also holds is still listed.
    expect(rows.map((row) => [row.source, row.id])).toEqual([
      ["reservation", "res-1"],
      ["request", "req-1"],
    ]);
    expect(rows[0]).toMatchObject({
      entityType: "asset",
      entityId: "asset-1",
      entityName: "Laptop (A-1)",
    });
  });
});

describe("cancelling a row", () => {
  const [held] = toMyRequestRows([request], []);
  const [booked] = toMyRequestRows([], [reservation]);

  it("sends a reservation to the reservation route", () => {
    expect(cancelCall(booked)).toEqual({
      url: "/api/asset/reservations",
      body: { id: "res-1", status: "cancelled" },
    });
    expect(cancelCall(held).url).toBe("/api/requests");
  });

  it("offers it for what is still open", () => {
    expect(canCancel(booked)).toBe(true);
    expect(canCancel({ ...booked, status: "approved" })).toBe(true);
    expect(canCancel({ ...booked, status: "rejected" })).toBe(false);
    expect(
      canCancel({ ...booked, status: "approved", endDate: "2020-01-01" }),
    ).toBe(false);
    expect(canCancel({ ...held, status: "pending" })).toBe(true);
    expect(canCancel(held)).toBe(false);
  });
});
