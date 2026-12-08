import { describe, it, expect } from "vitest";
import { createElement, type ComponentProps, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { FeatureGate } from "@/components/FeatureGate";
import {
  FeatureUnavailable,
  featureUnavailableMessage,
} from "@/components/FeatureUnavailable";
import { ManageBillingCard } from "@/components/ManageBillingCard";
import { GATED_FEATURES, type GatedFeature } from "@/lib/entitlements-shared";

const COMPONENTS_DIR = path.resolve(__dirname, "..");
const BILLING_LINK = 'href="/admin/settings?tab=billing"';

function gate(props: {
  feature?: GatedFeature;
  features: readonly GatedFeature[];
  billingEnabled?: boolean;
  fallback?: ReactNode;
}): string {
  const gateProps = {
    feature: props.feature ?? "tco_dashboard",
    features: props.features,
    billingEnabled: props.billingEnabled ?? false,
    fallback: props.fallback,
  } as ComponentProps<typeof FeatureGate>;
  return renderToStaticMarkup(
    createElement(FeatureGate, gateProps, createElement("p", null, "gated")),
  );
}

describe("FeatureGate", () => {
  it("renders its children when the feature is available", () => {
    const html = gate({ features: ["tco_dashboard"] });
    expect(html).toContain("gated");
    expect(html).not.toContain("not available");
  });

  it("renders the neutral panel when the feature is missing", () => {
    const html = gate({ features: ["procurement"] });
    expect(html).not.toContain(">gated<");
    expect(html).toContain(
      "TCO dashboard is not available for your organization.",
    );
  });

  it("links to the billing tab only when billing is enabled", () => {
    expect(gate({ features: [], billingEnabled: false })).not.toContain(
      BILLING_LINK,
    );
    expect(gate({ features: [], billingEnabled: true })).toContain(
      BILLING_LINK,
    );
  });

  it("renders the fallback instead of the panel, and nothing for null", () => {
    expect(
      gate({ features: [], fallback: createElement("em", null, "read-only") }),
    ).toContain("<em>read-only</em>");
    expect(gate({ features: [], fallback: null })).toBe("");
  });
});

describe("FeatureUnavailable", () => {
  it.each(GATED_FEATURES)("never names a plan or a price for %s", (feature) => {
    const html = renderToStaticMarkup(
      createElement(FeatureUnavailable, { feature, billingEnabled: true }),
    );
    expect(html).not.toMatch(
      /plan|upgrade|price|\$\d|starter|professional|enterprise/i,
    );
    expect(featureUnavailableMessage(feature)).toMatch(
      /^[A-Z][\w ]+ is not available for your organization\.$/,
    );
  });
});

describe("ManageBillingCard", () => {
  it("posts a plain form to the billing handoff", () => {
    const html = renderToStaticMarkup(createElement(ManageBillingCard));
    expect(html).toMatch(/<form [^>]*action="\/api\/billing\/handoff"/);
    expect(html).toMatch(/<form [^>]*method="post"/);
    expect(html).toContain('type="submit"');
  });
});

describe("gate components stay free of server code", () => {
  const FILES = [
    "FeatureGate.tsx",
    "FeatureUnavailable.tsx",
    "ManageBillingCard.tsx",
  ];

  it.each(FILES)("%s imports no server module", (file) => {
    const source = readFileSync(path.join(COMPONENTS_DIR, file), "utf8");
    const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
    for (const specifier of imports) {
      expect(specifier).not.toMatch(
        /prisma|deployment-mode|legacy-billing|\/entitlements$|org-access|api-auth|next\/headers|page-guards/,
      );
    }
  });

  it("FeatureGate is a client component", () => {
    const source = readFileSync(
      path.join(COMPONENTS_DIR, "FeatureGate.tsx"),
      "utf8",
    );
    expect(source.startsWith('"use client";')).toBe(true);
  });
});
