import type { MetadataRoute } from "next";

/**
 * robots.txt — public pages are indexable, every authenticated surface is not.
 * The dashboard, intake, tenant portal, platform console and API are
 * disallowed; the marketing/terms/privacy pages are open.
 *
 * 129 — before this, there was no robots at all and Google was crawling
 * authenticated URL patterns by guessing (and getting the login page for
 * each, which is pure noise in search).
 */
export default function robots(): MetadataRoute.Robots {
  const base =
    process.env["NEXT_PUBLIC_SITE_URL"]?.replace(/\/$/, "") ||
    "https://app.mattysplace.org.uk";
  return {
    rules: [
      {
        userAgent: "*",
        allow: ["/", "/privacy", "/terms"],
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
          "/jobs",       // contractor portal
          "/share",      // signed one-off links
          "/report",     // QR-driven report routes
          "/print",      // printable packs
        ],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
  };
}
