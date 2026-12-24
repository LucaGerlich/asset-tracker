import { describe, expect, it } from "vitest";
import { visibleDetails } from "@/lib/history-visibility";

const entry = (entity: string, details: unknown, actor = "u-actor") => ({
  entity,
  entityId: "record-1",
  details: details === null ? null : JSON.stringify(details),
  user: { userid: actor },
});

const viewer = (...permissions: string[]) => ({
  userId: "u-viewer",
  permissions: new Set(permissions),
});

const read = (details: string | null) =>
  details === null ? null : JSON.parse(details);

describe("visibleDetails — people", () => {
  const handOver = {
    item: "Laptop",
    userId: "u-1",
    user: "Jane Doe",
    fromUserId: "u-2",
  };

  it("leaves people out for somebody who may only view the item", () => {
    expect(
      read(visibleDetails(entry("asset", handOver), viewer("asset:view"))),
    ).toEqual({ item: "Laptop" });
  });

  it.each([
    ["asset", "asset:view", "asset:assign"],
    ["license", "license:view", "license:assign"],
    ["licence_seat", "license:view", "license:assign"],
    ["consumable", "consumable:view", "consumable:edit"],
    ["component", "component:view", "component:edit"],
    ["kit", "kit:view", "kit:checkout"],
  ])(
    "names them in %s entries for whoever hands it out",
    (entity, view, out) => {
      const row = entry(entity, handOver);
      expect(read(visibleDetails(row, viewer(view)))).toEqual({
        item: "Laptop",
      });
      expect(read(visibleDetails(row, viewer(view, out)))).toEqual(handOver);
    },
  );

  it("does not let the right for one kind of item count for another", () => {
    const rights = viewer("license:view", "asset:view", "asset:assign");
    expect(read(visibleDetails(entry("license", handOver), rights))).toEqual({
      item: "Laptop",
    });
  });

  it.each(["user:view", "audit:view"])("names them with %s", (right) => {
    const rights = viewer("asset:view", right);
    expect(read(visibleDetails(entry("asset", handOver), rights))).toEqual(
      handOver,
    );
  });

  it("names the viewer, but not who had the item before", () => {
    const own = { ...handOver, userId: "u-viewer", user: "Vic Viewer" };
    expect(
      read(visibleDetails(entry("asset", own), viewer("asset:view"))),
    ).toEqual({ item: "Laptop", userId: "u-viewer", user: "Vic Viewer" });
  });

  it.each([
    { transferType: "user_to_user", transferredTo: "Jane Doe" },
    { checkedOutToType: "user", targetLabel: "Jane Doe" },
    { type: "kit_checkout", targetUser: "Jane Doe", results: [{ u: "u-1" }] },
  ])("covers the fields of older entries: %o", (details) => {
    const shown = visibleDetails(entry("asset", details), viewer("asset:view"));
    expect(shown).not.toMatch(/Jane|u-1/);
  });

  it("leaves the holder out of recorded changes and keeps the others", () => {
    const row = entry("license", {
      changes: {
        licenceduserid: { from: "u-1", to: "u-2" },
        notes: { from: "a", to: "b" },
      },
    });
    expect(read(visibleDetails(row, viewer("license:view")))).toEqual({
      changes: { notes: { from: "a", to: "b" } },
    });
    expect(
      read(visibleDetails(row, viewer("license:view", "license:assign"))),
    ).toHaveProperty("changes.licenceduserid");
  });
});

describe("visibleDetails — kinds of records", () => {
  it("needs the right to edit assets for maintenance", () => {
    const row = entry("maintenance", { changes: { cost: { from: 1, to: 2 } } });
    expect(visibleDetails(row, viewer("asset:view", "user:view"))).toBeNull();
    expect(visibleDetails(row, viewer("asset:edit"))).toBe(row.details);
    expect(visibleDetails(row, viewer("audit:view"))).toBe(row.details);
  });

  it.each(["ticket", "Webhook", "api_key", "something_new"])(
    "shows %s details only with audit:view, or to who did it",
    (entity) => {
      const row = entry(entity, { title: "x", url: "https://example.com" });
      expect(visibleDetails(row, viewer("user:view"))).toBeNull();
      expect(visibleDetails(row, viewer("audit:view"))).toBe(row.details);
      const own = { ...row, user: { userid: "u-viewer" } };
      expect(visibleDetails(own, viewer())).toBe(row.details);
    },
  );

  it("does not show automation rules, which are filed under assets", () => {
    const row = entry("asset", { type: "automation_rule", changes: { a: 1 } });
    expect(visibleDetails(row, viewer("asset:view", "user:view"))).toBeNull();
  });

  it("shows people the entries about their own account", () => {
    const row = { ...entry("user", { a: 1 }), entityId: "u-viewer" };
    expect(visibleDetails(row, viewer())).toBe(row.details);
    expect(
      visibleDetails({ ...row, entityId: "u-other" }, viewer()),
    ).toBeNull();
  });
});

describe("visibleDetails — addresses and browser data", () => {
  it("needs audit:view, also in entries about oneself", () => {
    const row = {
      ...entry("user", { type: "x", ip: "10.0.0.7", reasons: ["10.0.0.7"] }),
      entityId: "u-viewer",
    };
    expect(read(visibleDetails(row, viewer("user:view")))).toEqual({
      type: "x",
    });
    expect(visibleDetails(row, viewer("audit:view"))).toBe(row.details);
  });

  it("drops details it cannot read", () => {
    const row = { ...entry("asset", null), details: "Jane Doe got it" };
    expect(visibleDetails(row, viewer("asset:view"))).toBeNull();
    expect(visibleDetails(row, viewer("audit:view"))).toBe(row.details);
  });
});

describe("visibleDetails — a licence holder's address", () => {
  const update = entry("license", {
    changes: { licensedtoemail: { from: null, to: "it@example.com" } },
  });
  const handOver = entry("license", { item: "Licence (it@example.com)" });

  it("is left out for somebody who may only view licences", () => {
    const rights = viewer("license:view");
    expect(read(visibleDetails(update, rights))).toEqual({ changes: {} });
    expect(visibleDetails(handOver, rights)).not.toContain("it@example.com");
  });

  it.each(["user:view", "license:assign", "license:edit"])(
    "is shown with %s",
    (right) => {
      const rights = viewer("license:view", right);
      expect(visibleDetails(update, rights)).toContain("it@example.com");
      expect(visibleDetails(handOver, rights)).toContain("it@example.com");
    },
  );
});
