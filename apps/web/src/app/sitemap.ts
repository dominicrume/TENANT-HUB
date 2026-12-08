import type { MetadataRoute } from "next";

/**
 * sitemap.xml — the public marketing/legal pages only. Every authenticated
 * surface is covered by robots.ts disallow. 129.
 */
export default function sitemap(): MetadataRoute.Sitemap {
  const base =
    process.env["NEXT_PUBLIC_SITE_URL"]?.replace(/\/$/, "") ||
    "https://app.mattysplace.org.uk";
  const now = new Date();
  return [
    { url: `${base}/`,        lastModified: now, changeFrequency: "weekly",  priority: 1.0 },
    { url: `${base}/privacy`, lastModified: now, changeFrequency: "yearly",  priority: 0.3 },
    { url: `${base}/terms`,   lastModified: now, changeFrequency: "yearly",  priority: 0.3 },
  ];
}
