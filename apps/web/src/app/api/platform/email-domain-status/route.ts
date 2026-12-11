import { NextResponse } from "next/server";
import { withRouteHandler } from "../../../../lib/api-handler";
import { isPlatformOwner } from "../../../../lib/user-admin";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * 160 — GET /api/platform/email-domain-status
 *
 * Replaces the always-on "Email delivery · action needed" banner on the
 * Users settings tab with a live reality check against Resend's own API.
 * Before this, the banner was hardcoded to show for every platform owner
 * — it never actually checked whether the domain was verified, and it
 * showed hardcoded DNS values (eu-west-1) that didn't match the real
 * records Resend wants for this account (us-east-1). Rume added some
 * DNS entries at Railway and reasonably asked why it still shouted at
 * him. Answer: the banner was lying. Now it tells the truth.
 *
 * Returns the first (usually only) domain on the Resend account with:
 *   · verified: boolean — true only when Resend says status === "verified"
 *   · domain, region, status (raw), checkedAt (now, ISO)
 *   · records: the exact DNS records Resend currently expects + the
 *     per-record status so the UI can pinpoint what's still missing
 *
 * Returns { configured: false } if RESEND_API_KEY isn't set — the banner
 * will tell the user to configure it first rather than blowing up.
 *
 * Platform-owner only. Rate-limited only by Resend upstream (usually fine
 * — this is called once when the Users tab opens). Cache-Control: no-store
 * so a stale yes/no never persists past the click that caused it.
 */
export const GET = withRouteHandler({ resource: "sessions", action: "read" }, async (_req, _ctx, auth) => {
  if (!isPlatformOwner(auth.actor)) {
    return NextResponse.json({ error: "Not permitted" }, { status: 403 });
  }

  const key = process.env.RESEND_API_KEY;
  if (!key) {
    return NextResponse.json(
      { configured: false, reason: "RESEND_API_KEY not set on the server" },
      { headers: { "Cache-Control": "no-store" } },
    );
  }

  try {
    // 1. List domains — usually exactly one.
    const listRes = await fetch("https://api.resend.com/domains", {
      headers: { Authorization: `Bearer ${key}` },
      // next: { revalidate: 0 } — explicit no-cache at the fetch layer too.
      cache: "no-store",
    });
    if (!listRes.ok) {
      return NextResponse.json(
        { configured: true, error: `Resend list domains failed: HTTP ${listRes.status}` },
        { status: 502, headers: { "Cache-Control": "no-store" } },
      );
    }
    const list = (await listRes.json()) as { data?: Array<{ id: string; name: string; status: string; region: string }> };
    const first = list.data?.[0];
    if (!first) {
      return NextResponse.json(
        {
          configured: true,
          verified: false,
          domain: null,
          status: "not_added",
          message: "No domain in Resend yet. Add one at resend.com/domains.",
          checkedAt: new Date().toISOString(),
        },
        { headers: { "Cache-Control": "no-store" } },
      );
    }

    // 2. Fetch the per-record detail for that domain so the banner can
    //    show which specific DNS entries are missing.
    const detailRes = await fetch(`https://api.resend.com/domains/${first.id}`, {
      headers: { Authorization: `Bearer ${key}` },
      cache: "no-store",
    });
    const detail = detailRes.ok
      ? ((await detailRes.json()) as { records?: Array<{ record: string; name: string; type: string; value: string; status: string; priority?: number }> })
      : { records: [] };

    return NextResponse.json(
      {
        configured: true,
        verified: first.status === "verified",
        domain: first.name,
        region: first.region,
        status: first.status,
        records: detail.records ?? [],
        checkedAt: new Date().toISOString(),
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : "unknown error";
    return NextResponse.json(
      { configured: true, error: `Resend check failed: ${msg}` },
      { status: 502, headers: { "Cache-Control": "no-store" } },
    );
  }
});
