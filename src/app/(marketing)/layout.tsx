import type { Metadata } from "next";
import type { ReactNode } from "react";
import { headers } from "next/headers";
import { getMarketingUrl } from "@/lib/url";
import { MarketingNav } from "@/components/marketing/MarketingNav";
import { MarketingFooter } from "@/components/marketing/MarketingFooter";
import { MarketingAnalytics } from "@/components/marketing/MarketingAnalytics";
import { getAnalyticsConfig } from "@/lib/analytics-config";

// The root layout sets metadataBase to the app URL; marketing pages (OG image,
// canonicals) must resolve against the marketing origin.
export const metadata: Metadata = { metadataBase: new URL(getMarketingUrl()) };

export default async function MarketingLayout({
  children,
}: {
  children: ReactNode;
}) {
  const analytics = getAnalyticsConfig();
  const nonce = (await headers()).get("x-nonce") ?? undefined;

  return (
    <div className="mkt bg-mkt-bg text-mkt-text font-mkt-sans flex min-h-screen flex-col">
      {analytics && (
        <MarketingAnalytics
          scriptUrl={analytics.scriptUrl}
          websiteId={analytics.websiteId}
          nonce={nonce}
        />
      )}
      <MarketingNav />
      <main id="main-content" className="flex-1">
        {children}
      </main>
      <MarketingFooter />
    </div>
  );
}
