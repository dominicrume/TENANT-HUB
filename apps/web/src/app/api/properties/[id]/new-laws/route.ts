import { NextResponse } from "next/server";
import { db } from "@tenant-hub/db";
import { withRouteHandler } from "../../../../../lib/api-handler";

export const dynamic = "force-dynamic";

/**
 * GET /api/properties/[id]/new-laws — the thin per-property count the property
 * page's banner reads. Returns how many 'new'-status regulation_impacts rows
 * tie to this property, newest title + id so the banner can deep-link to the
 * full /new-laws screen filtered to this property.
 *
 * 126 / sync gap: a regulation that the agent has already linked to this
 * property was only visible on the /new-laws screen; a manager opening the
 * property page itself had no cue to look. Now the banner carries the count.
 */
export const GET = withRouteHandler(
  { resource: "tenants", action: "read" },
  async (_req, { params }, auth) => {
    if (!auth.actor.org_id) return NextResponse.json({ new_count: 0, newest: null });
    const r = await db().query<{
      new_count: number;
      newest_id: string | null;
      newest_title: string | null;
      newest_published_on: string | null;
    }>(
      `SELECT
         COUNT(*) FILTER (WHERE i.status = 'new')::int           AS new_count,
         (SELECT r.id   FROM regulation_impacts ii
            JOIN regulation_items r ON r.id = ii.regulation_item_id
           WHERE ii.property_id = $1 AND ii.org_id = $2 AND ii.status = 'new'
           ORDER BY COALESCE(r.published_on, r.created_at::date) DESC, r.created_at DESC LIMIT 1) AS newest_id,
         (SELECT r.title FROM regulation_impacts ii
            JOIN regulation_items r ON r.id = ii.regulation_item_id
           WHERE ii.property_id = $1 AND ii.org_id = $2 AND ii.status = 'new'
           ORDER BY COALESCE(r.published_on, r.created_at::date) DESC, r.created_at DESC LIMIT 1) AS newest_title,
         (SELECT r.published_on::text FROM regulation_impacts ii
            JOIN regulation_items r ON r.id = ii.regulation_item_id
           WHERE ii.property_id = $1 AND ii.org_id = $2 AND ii.status = 'new'
           ORDER BY COALESCE(r.published_on, r.created_at::date) DESC, r.created_at DESC LIMIT 1) AS newest_published_on
         FROM regulation_impacts i
        WHERE i.property_id = $1 AND i.org_id = $2`,
      [params.id, auth.actor.org_id],
    );
    const row = r.rows[0];
    return NextResponse.json(
      {
        new_count: row?.new_count ?? 0,
        newest: row?.newest_id
          ? { id: row.newest_id, title: row.newest_title, published_on: row.newest_published_on }
          : null,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  },
);
