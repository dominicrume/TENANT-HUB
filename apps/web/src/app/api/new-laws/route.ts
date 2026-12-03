import { NextResponse } from "next/server";
import { db } from "@tenant-hub/db";
import { withRouteHandler } from "../../../lib/api-handler";

export const dynamic = "force-dynamic";

/**
 * GET /api/new-laws — the inbox of regulatory changes the regulation-watch
 * agent (apps/worker/src/agents/regulation-watch.ts) picks up from UK gov
 * feeds. Reads regulation_items (migration 036) + joins regulation_impacts
 * so a manager can see which of their own properties the law affects, and
 * whether an impact row is still 'new' or already addressed.
 *
 * 111 / C35 — the agent has been populating this table since migration 036;
 * the UI side was unbuilt. Running cost became visible value today.
 */
export const GET = withRouteHandler({ resource: "tenants", action: "read" }, async (_req, _ctx, auth) => {
  if (!auth.actor.org_id) return NextResponse.json({ items: [] });

  const r = await db().query<{
    id: string;
    external_id: string;
    title: string | null;
    published_on: string | null;
    url: string | null;
    summary: string | null;
    category: string | null;
    applies_to: string;
    confidence: string | null;
    created_at: string;
    properties_affected: number;
    properties_new: number;
  }>(
    `SELECT
       r.id, r.external_id, r.title, r.published_on, r.url, r.summary,
       r.category, r.applies_to, r.confidence, r.created_at,
       COALESCE(i.total_count, 0)::int AS properties_affected,
       COALESCE(i.new_count,   0)::int AS properties_new
       FROM regulation_items r
       LEFT JOIN (
         SELECT regulation_item_id,
                COUNT(*)                                   AS total_count,
                COUNT(*) FILTER (WHERE status = 'new')      AS new_count
           FROM regulation_impacts
          WHERE org_id = $1
          GROUP BY regulation_item_id
       ) i ON i.regulation_item_id = r.id
      WHERE r.org_id = $1
      ORDER BY COALESCE(r.published_on, r.created_at::date) DESC, r.created_at DESC
      LIMIT 200`,
    [auth.actor.org_id],
  );

  return NextResponse.json({ items: r.rows }, { headers: { "Cache-Control": "no-store" } });
});
