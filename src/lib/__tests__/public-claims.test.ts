import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { PLANS } from "@/lib/stripe";
import { getSoftwareApplicationSchema } from "@/lib/structured-data";
import { metadata } from "@/app/(marketing)/pricing/page";

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

const PRICING_CLIENT = "src/app/(marketing)/pricing/PricingPageClient.tsx";
const UNSUPPORTED_CLAIMS = [
  "SCIM",
  "SAML",
  "Priority support",
  "Dedicated support",
  "EU-hosted",
  "Hosted in the EU",
  "250 assets",
];

describe("public claims match the plans in stripe.ts", () => {
  it("pricing metadata states the Starter limits", () => {
    const description = String(metadata.description);
    expect(description).toContain(`${PLANS.starter.maxAssets} assets`);
    expect(description).toContain(`${PLANS.starter.maxUsers} users`);
  });

  it("structured data offer states the Starter limits and no SSO", () => {
    const schema = getSoftwareApplicationSchema() as {
      offers: { description: string };
      featureList: string[];
    };
    expect(schema.offers.description).toContain(
      `${PLANS.starter.maxAssets} assets and ${PLANS.starter.maxUsers} users`,
    );
    expect(schema.featureList.join(" ")).not.toMatch(/SSO/);
  });

  it("pricing cards show the plan limits and prices from stripe.ts", () => {
    const client = read(PRICING_CLIENT);
    expect(client).toContain(`Up to ${PLANS.starter.maxAssets} assets`);
    expect(client).toContain(`${PLANS.starter.maxUsers} users`);
    expect(client).toContain(
      `Up to ${PLANS.professional.maxAssets.toLocaleString("en-US")} assets`,
    );
    expect(client).toContain(`${PLANS.professional.maxUsers} users`);
    expect(client).toContain(`$${PLANS.professional.price / 100}`);
    expect(client).toContain(`$${PLANS.enterprise.price / 100}`);
  });

  it.each([
    PRICING_CLIENT,
    "src/components/marketing/content.ts",
    "src/lib/seo.ts",
    "src/lib/structured-data.ts",
    "src/app/(marketing)/pricing/page.tsx",
  ])("%s makes none of the unsupported claims", (file) => {
    const text = read(file).toLowerCase();
    for (const phrase of UNSUPPORTED_CLAIMS) {
      expect(text, `${file} contains "${phrase}"`).not.toContain(
        phrase.toLowerCase(),
      );
    }
  });
});
