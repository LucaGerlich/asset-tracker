import type { MetadataRoute } from "next";

// The app is not meant to be indexed; public pages live on the marketing site.
export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: "*", disallow: "/" }] };
}
