/**
 * /llms.txt — the Lighthouse Agentic Browsing audit expects a markdown file
 * at this path describing the site in a way an AI agent can read. Follows
 * the https://llmstxt.org/ spec: an H1 with the product name, a > blockquote
 * summary, then sections of markdown links the agent can follow.
 *
 * Kept as a route handler so the content is one artefact (not a file in a
 * public/ dir we don't have) and the base URL can be environment-driven.
 * 134 / Lighthouse push to 100.
 */
export const runtime = "edge";

export function GET() {
  const base =
    process.env["NEXT_PUBLIC_SITE_URL"]?.replace(/\/$/, "") ||
    "https://app.mattysplace.org.uk";

  const body = `# Matty's Place — Tenant Hub

> Supported housing, run by an operations console. Housing benefit chased, rent reconciled, certificates watched, repairs triaged — checked every day so staff only see the decisions that need a person. Built for UK HMO operators, housing associations and supported-accommodation landlords.

## About

- [Home](${base}/): what the product is and who it's for.
- [Pricing](${base}/#pricing): flat-fee tiers by organisation size.
- [Privacy](${base}/privacy): how we handle tenant data.
- [Terms](${base}/terms): service terms.

## Product summary

- Role-based console for Admin, Manager, Support Worker, Contractor and Tenant.
- Every write is audited; the tenant signature is bound to a canonical hash and stamped asynchronously to Polygon.
- AI assistants (draft, tidy, shorten, OCR, voice-to-fields) are opt-in and billed either to the platform's key or a tenant's own BYOK key.
- Multi-landlord: one organisation can host many landlord portfolios, with per-landlord scoping on every read.

## For agents

- The marketing pages (/, /privacy, /terms) are the only crawlable surface. The console, intake wizard, tenant portal and all /api/* routes require sign-in and are listed in /robots.txt disallow.
- API routes under /api/* are intentionally undocumented for agents — the product is bespoke software for named housing associations (Ash Shahada Housing Association Ltd / Matty's Place / Reliance Housing), not an open platform.
- Contact for enquiries: via the sign-in page (invite-only onboarding).

## Operator

MCKI Solutions Ltd, Birmingham, UK — building and running Tenant Hub for Ash Shahada Housing Association Ltd.
`;

  return new Response(body, {
    headers: {
      "content-type": "text/markdown; charset=utf-8",
      "cache-control": "public, max-age=3600",
    },
  });
}
