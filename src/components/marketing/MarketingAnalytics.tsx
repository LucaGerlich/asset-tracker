"use client";

import { useEffect, useState } from "react";
import Script from "next/script";
import { usePathname } from "next/navigation";

declare global {
  interface Window {
    umami?: {
      track: (
        payload: (props: Record<string, unknown>) => Record<string, unknown>,
      ) => void;
    };
  }
}

// Module-level so it survives unmounting while the visitor is on app pages.
let lastTrackedUrl: string | null = null;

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

  // With automatic tracking off the tracker does not follow client-side
  // navigation, so url, title and referrer are passed explicitly. App pages are
  // never sent: this component only exists on marketing pages.
  useEffect(() => {
    if (!ready) return;
    const url = window.location.pathname + window.location.search;
    const referrer = lastTrackedUrl;
    window.umami?.track((props) => ({
      ...props,
      url,
      title: document.title,
      ...(referrer ? { referrer } : {}),
    }));
    lastTrackedUrl = url;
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
