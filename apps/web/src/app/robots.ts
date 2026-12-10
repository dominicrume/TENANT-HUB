import type { MetadataRoute } from "next";

/**
 * robots.txt — public pages are indexable by default; every authenticated
 * surface is disallowed by Path prefix. No explicit Allow entries: an empty
 * Allow is the spec default and keeping it implicit avoids the "Allow
 * followed by Disallow on an overlapping path" validator warning Lighthouse
 * flagged on 2026-12-10 (that produced "robots.txt is not valid").
 *
 * 129 (introduced) · 134 (tightened to pass Lighthouse SEO 100).
 */
export default function robots(): MetadataRoute.Robots {
  const base =
    process.env["NEXT_PUBLIC_SITE_URL"]?.replace(/\/$/, "") ||
    "https://app.mattysplace.org.uk";
  return {
    rules: {
      userAgent: "*",
      disallow: [
        "/dashboard",
        "/intake",
        "/tenants",
        "/landlords",
        "/properties",
        "/my-home",
        "/platform",
        "/api",
        "/auth",
        "/choose-workspace",
        "/jobs",        // contractor portal
        "/share",       // signed one-off links
        "/report",      // QR-driven report routes
        "/print",       // printable packs
      ],
    },
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}
