import { NextResponse } from "next/server";
import { db } from "@tenant-hub/db";
import { withRouteHandler } from "../../../../../lib/api-handler";
import { landlordScope } from "../../../../../lib/landlord-scope";

export const dynamic = "force-dynamic";

/**
 * GET /api/tenants/[id]/cadence-status — returns the two ambient signals the
 * UX walk audit flagged as invisible today: the quarterly review's due date,
 * and days since the last wellbeing check. The tenant page renders amber
 * chips off this; the agent also surfaces them in /needs-you.
 *
 * Quarterly review: reads the stored reliance-support-plan form's
 * review_date; nothing else tracks it.
 * Wellbeing check: counts days since the most recent sessions row with
 * kind='wellbeing_check' (migration 071).
 *
 * 123 / UX walk 2026-12-03: "the quarterly review silently becomes overdue;
 * the wellbeing cadence lives only in a manager's head".
 */
export const GET = withRouteHandler({ resource: "tenants", action: "read" }, async (_req, { params }, auth) => {
  if (!auth.actor.org_id) return NextResponse.json(null);
  const scope = landlordScope(auth, "tenantsTable", { col: "id", paramIndex: 3, includeUnhoused: true });
  const tenantR = await db().query<{ id: string }>(
    `SELECT id FROM tenants WHERE id = $1 AND org_id = $2${scope.sql}`,
    [params.id, auth.actor.org_id, ...scope.params],
  );
  if (!tenantR.rows[0]) return NextResponse.json({ error: "Tenant not found" }, { status: 404 });

  // Support plan review_date lives inside the forms table's jsonb `data`.
  // 144 — bug fix: tenant_forms.template_id is a UUID that FK-references
  // form_templates(id); the human-readable "reliance-support-plan" is the
  // form_templates.key column, not the template_id. Original query (123)
  // compared a UUID column to that string and Postgres threw
  // "invalid input syntax for type uuid: 'reliance-support-plan'" on every
  // tenant page load. Joining through form_templates fixes it.
  const planR = await db().query<{ data: { review_date?: string | null } }>(
    `SELECT tf.data FROM tenant_forms tf
       JOIN form_templates ft ON ft.id = tf.template_id
      WHERE tf.tenant_id = $1 AND ft.key = 'reliance-support-plan'
      ORDER BY tf.updated_at DESC
      LIMIT 1`,
    [params.id],
  );
  const reviewDate = planR.rows[0]?.data?.review_date || null;
  const reviewDaysUntil = reviewDate
    ? Math.round((new Date(reviewDate).getTime() - Date.now()) / 86400000)
    : null;

  const lastCheckR = await db().query<{ session_date: string }>(
    `SELECT session_date FROM sessions
      WHERE tenant_id = $1 AND kind = 'wellbeing_check'
      ORDER BY session_date DESC, created_at DESC
      LIMIT 1`,
    [params.id],
  );
  const wellbeingDaysSince = lastCheckR.rows[0]?.session_date
    ? Math.floor((Date.now() - new Date(lastCheckR.rows[0].session_date).getTime()) / 86400000)
    : null;

  return NextResponse.json(
    {
      review: {
        date: reviewDate,
        days_until: reviewDaysUntil,
        overdue: reviewDaysUntil !== null && reviewDaysUntil < 0,
        due_soon: reviewDaysUntil !== null && reviewDaysUntil >= 0 && reviewDaysUntil <= 14,
      },
      wellbeing: {
        last_date: lastCheckR.rows[0]?.session_date ?? null,
        days_since: wellbeingDaysSince,
        due:     wellbeingDaysSince !== null && wellbeingDaysSince >= 4,
        overdue: wellbeingDaysSince !== null && wellbeingDaysSince >= 7,
      },
    },
    { headers: { "Cache-Control": "no-store" } },
  );
});
