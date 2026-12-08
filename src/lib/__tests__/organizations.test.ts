import { describe, it, expect, vi, afterEach } from "vitest";
import type { Prisma } from "@prisma/client";
import { createOrganization, organizationApiSelect } from "@/lib/organizations";
import type { Entitlements } from "@/lib/entitlements-shared";
import {
  TEST_NEW_ORG_ENTITLEMENTS,
  stubCloudMode,
} from "../../../tests/setup/cloud-mode";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("organizationApiSelect", () => {
  it("selects only the fields tenants may see", () => {
    expect(Object.keys(organizationApiSelect).sort()).toEqual([
      "createdAt",
      "description",
      "id",
      "isActive",
      "name",
      "settings",
      "slug",
      "updatedAt",
    ]);
  });
});

describe("createOrganization", () => {
  const created = {
    id: "org-1",
    name: "Acme",
    slug: "acme",
    createdAt: new Date("2026-10-12T08:00:00.000Z"),
  };

  function fakeTx() {
    const create = vi.fn().mockResolvedValue(created);
    const tx = {
      organization: { create },
    } as unknown as Prisma.TransactionClient;
    return { tx, create };
  }

  function dataOf(create: ReturnType<typeof vi.fn>): Record<string, unknown> {
    return create.mock.calls[0][0].data;
  }

  const explicit: Entitlements = {
    features: ["scim"],
    maxAssets: 7,
    maxUsers: null,
  };

  it("creates the row inside the given transaction with the allow-listed select", async () => {
    const { tx, create } = fakeTx();

    const result = await createOrganization(tx, { name: "Acme", slug: "acme" });

    expect(result).toBe(created);
    expect(create).toHaveBeenCalledTimes(1);
    expect(create.mock.calls[0][0].select).toBe(organizationApiSelect);
    expect(dataOf(create)).toMatchObject({ name: "Acme", slug: "acme" });
  });

  it("stores no entitlements outside cloud mode, even with a stale NEW_ORG_ENTITLEMENTS", async () => {
    vi.stubEnv(
      "NEW_ORG_ENTITLEMENTS",
      JSON.stringify(TEST_NEW_ORG_ENTITLEMENTS),
    );
    const { tx, create } = fakeTx();

    await createOrganization(tx, { name: "Acme", slug: "acme" });

    expect(dataOf(create)).not.toHaveProperty("entitlements");
  });

  it("stores NEW_ORG_ENTITLEMENTS in cloud mode, read again for every organization", async () => {
    stubCloudMode();
    const first = fakeTx();
    await createOrganization(first.tx, { name: "A", slug: "a" });
    vi.stubEnv(
      "NEW_ORG_ENTITLEMENTS",
      JSON.stringify({ features: ["api_keys"], maxAssets: 5, maxUsers: 1 }),
    );
    const second = fakeTx();
    await createOrganization(second.tx, { name: "B", slug: "b" });

    expect(dataOf(first.create).entitlements).toEqual(
      TEST_NEW_ORG_ENTITLEMENTS,
    );
    expect(dataOf(second.create).entitlements).toEqual({
      features: ["api_keys"],
      maxAssets: 5,
      maxUsers: 1,
    });
  });

  it("prefers explicit entitlements, in and outside cloud mode", async () => {
    const outside = fakeTx();
    await createOrganization(outside.tx, {
      name: "Acme",
      slug: "acme",
      entitlements: explicit,
    });
    stubCloudMode();
    const inside = fakeTx();
    await createOrganization(inside.tx, {
      name: "Acme",
      slug: "acme",
      entitlements: explicit,
    });

    expect(dataOf(outside.create).entitlements).toEqual(explicit);
    expect(dataOf(inside.create).entitlements).toEqual(explicit);
  });

  it.each([
    ["missing", ""],
    ["not JSON", "{not json"],
    [
      "invalid",
      JSON.stringify({ features: ["white_label"], maxAssets: 1, maxUsers: 1 }),
    ],
  ])(
    "refuses to create an organization when NEW_ORG_ENTITLEMENTS is %s in cloud mode",
    async (_label, value) => {
      stubCloudMode();
      vi.stubEnv("NEW_ORG_ENTITLEMENTS", value);
      const { tx, create } = fakeTx();

      await expect(
        createOrganization(tx, { name: "Acme", slug: "acme" }),
      ).rejects.toThrow();
      expect(create).not.toHaveBeenCalled();
    },
  );

  it("writes the legacy billing columns only when given", async () => {
    const trialEndsAt = new Date("2026-10-26T08:00:00.000Z");
    const withLegacy = fakeTx();
    await createOrganization(withLegacy.tx, {
      name: "Acme",
      slug: "acme",
      legacy: {
        plan: "professional",
        trialEndsAt,
        maxAssets: 5000,
        maxUsers: 25,
      },
    });
    const without = fakeTx();
    await createOrganization(without.tx, { name: "Acme", slug: "acme" });

    expect(dataOf(withLegacy.create)).toMatchObject({
      plan: "professional",
      trialEndsAt,
      maxAssets: 5000,
      maxUsers: 25,
    });
    for (const column of ["plan", "trialEndsAt", "maxAssets", "maxUsers"]) {
      expect(dataOf(without.create)).not.toHaveProperty(column);
    }
  });

  it("passes description and settings through and omits absent settings", async () => {
    const withSettings = fakeTx();
    await createOrganization(withSettings.tx, {
      name: "Acme",
      slug: "acme",
      description: "Main site",
      settings: { theme: "dark" },
    });
    const without = fakeTx();
    await createOrganization(without.tx, { name: "Acme", slug: "acme" });

    expect(dataOf(withSettings.create)).toMatchObject({
      description: "Main site",
      settings: { theme: "dark" },
    });
    expect(dataOf(without.create)).not.toHaveProperty("settings");
  });

  it("never writes lock, suspension or Stripe state", async () => {
    stubCloudMode();
    const { tx, create } = fakeTx();

    await createOrganization(tx, { name: "Acme", slug: "acme" });

    const data = dataOf(create);
    for (const column of ["lockedAt", "suspendedAt", "stripeCustomerId"]) {
      expect(data).not.toHaveProperty(column);
    }
  });
});
