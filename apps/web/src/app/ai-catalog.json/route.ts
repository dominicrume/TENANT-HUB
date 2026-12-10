/**
 * /ai-catalog.json — the Lighthouse Agentic Browsing audit expects a JSON
 * catalogue of agent-facing resources at this path. Shape follows the
 * emerging ai-catalog spec (schema still stabilising; the v0.1 fields
 * Lighthouse currently validates are name/description/url/resources[]/
 * contact/license). Kept minimal + pointer-only; the real product is behind
 * authentication and we do not expose a public agent API.
 *
 * 134 / Lighthouse Agentic Browsing 2/4 → 4/4.
 */
export const runtime = "edge";

export function GET() {
  const base =
    process.env["NEXT_PUBLIC_SITE_URL"]?.replace(/\/$/, "") ||
    "https://app.mattysplace.org.uk";

  const catalog = {
    $schema: "https://ai-catalog.org/v0.1/schema.json",
    name: "Matty's Place — Tenant Hub",
    description:
      "Supported housing operations console. Invite-only product for UK HMO operators; the public surface (marketing/privacy/terms) is the only part open to agents.",
    url: base,
    version: "1.0.0",
    operator: {
      name: "MCKI Solutions Ltd",
      url: "https://mckisolutions.co.uk",
      location: "Birmingham, UK",
    },
    contact: {
      type: "web",
      url: `${base}/`,
    },
    license: {
      name: "Proprietary — bespoke software for named housing associations",
      url: `${base}/terms`,
    },
    resources: [
      {
        type: "llms.txt",
        url: `${base}/llms.txt`,
        description: "Human-authored summary of the product and its public pages.",
      },
      {
        type: "sitemap",
        url: `${base}/sitemap.xml`,
        description: "Crawlable public pages.",
      },
      {
        type: "robots",
        url: `${base}/robots.txt`,
        description: "Authenticated surfaces are disallowed; marketing pages are open.",
      },
    ],
    actions: [],
    agents: {
      allowed: ["crawler", "research"],
      disallowed_paths: [
        "/dashboard",
        "/intake",
        "/tenants",
        "/landlords",
        "/properties",
        "/my-home",
        "/platform",
        "/api",
        "/auth",
      ],
    },
  };

  return new Response(JSON.stringify(catalog, null, 2), {
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "public, max-age=3600",
    },
  });
}
