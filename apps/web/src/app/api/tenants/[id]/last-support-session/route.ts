import { NextResponse } from "next/server";
import { db } from "@tenant-hub/db";
import { withRouteHandler } from "../../../../../lib/api-handler";
import { landlordScope } from "../../../../../lib/landlord-scope";

export const dynamic = "force-dynamic";

/**
 * GET /api/tenants/[id]/last-support-session — the Golden Thread prompt. Returns
 * the most recent support_session for this tenant and which areas it covered,
 * so the new-session form can show "Last session (dd/mm/yyyy) you covered:
 * Banking, GP registration. Follow up?" and the worker doesn't drop a topic
 * for weeks without noticing.
 *
 * Returns null when there's no prior support_session yet (the first-ever
 * session has nothing to follow up).
 *
 * 114 / Rume 2026-12-03: "when you speak about something make sure it's
 * followed up" — Reliance's Golden Thread rule, enforced by surfacing last
 * week's topics at the top of this week's form.
 */
export const GET = withRouteHandler({ resource: "sessions", action: "read" }, async (_req, { params }, auth) => {
  if (!auth.actor.org_id) return NextResponse.json(null);
  const scope = landlordScope(auth, "tenantsTable", { col: "id", paramIndex: 3, includeUnhoused: true });
  const tenantR = await db().query<{ id: string }>(
    `SELECT id FROM tenants WHERE id = $1 AND org_id = $2${scope.sql}`,
    [params.id, auth.actor.org_id, ...scope.params],
  );
  if (!tenantR.rows[0]) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  const sessionR = await db().query<{ id: string; session_date: string; created_at: string }>(
    `SELECT id, session_date, created_at FROM sessions
      WHERE tenant_id = $1 AND kind = 'support_session'
      ORDER BY session_date DESC, created_at DESC
      LIMIT 1`,
    [params.id],
  );
  const last = sessionR.rows[0];
  if (!last) return NextResponse.json(null);

  // objective_id is a preset id ("aew-bank", "bh-gp"). We return the raw ids;
  // the client UI resolves them to titles via SUPPORT_PLAN_PRESETS — one source
  // of truth, no server-side catalog to drift against.
  const areasR = await db().query<{ objective_id: string }>(
    `SELECT objective_id FROM session_area_notes WHERE session_id = $1`,
    [last.id],
  );

  return NextResponse.json(
    {
      session_id: last.id,
      session_date: last.session_date,
      created_at: last.created_at,
      objectives_covered: areasR.rows.map((r) => r.objective_id),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});
