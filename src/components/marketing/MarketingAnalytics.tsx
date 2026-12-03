"use client";

import { useEffect, useState } from "react";
import Script from "next/script";
import { usePathname } from "next/navigation";

declare global {
  interface Window {
    umami?: { track: () => void };
  }
}

type MarketingAnalyticsProps = {
  scriptUrl: string;
  websiteId: string;
  nonce?: string;
};

export function MarketingAnalytics({
  scriptUrl,
  websiteId,
  nonce,
}: MarketingAnalyticsProps) {
  const pathname = usePathname();
  const [ready, setReady] = useState(false);

  // Auto-tracking is off, so each client-side navigation is reported here.
  // The component only exists on marketing pages, so app pages are never sent.
  useEffect(() => {
    if (ready) window.umami?.track();
  }, [ready, pathname]);

  return (
    <Script
      src={scriptUrl}
      data-website-id={websiteId}
      data-auto-track="false"
      strategy="afterInteractive"
      nonce={nonce}
      onReady={() => setReady(true)}
    />
  );
}
