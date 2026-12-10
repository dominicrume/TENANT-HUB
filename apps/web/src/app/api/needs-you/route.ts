import { NextResponse } from "next/server";
import { db } from "@tenant-hub/db";
import { withRouteHandler } from "../../../lib/api-handler";
import { buildNeedsYou, type TenantRow, type ChargeRow, type TicketRow, type DraftRow, type HandoverRow, type ReviewRow, type WellbeingRow } from "@tenant-hub/domain";
import { toSafeErrorMessage } from "../../../lib/safe-error";
import { landlordScope } from "../../../lib/landlord-scope";

export const dynamic = "force-dynamic";

/**
 * GET /api/needs-you — the decisions waiting for a person, plus the four stat
 * tiles, in one response. One query set feeds both the Today page and the nav
 * badge (H8). Reads via packages/db with explicit org_id scoping, replacing
 * what Supabase RLS used to scope implicitly:
 *  - tenants, maintenance_tickets, shift_handovers carry org_id directly.
 *  - service_charges has no org_id of its own — scoped via its tenant.
 *  - drafts has neither org_id nor tenant_id — scoped via created_by's profile.
 */
export const GET = withRouteHandler({ resource: "tenants", action: "read" }, async (_req, _ctx, auth) => {
  if (!auth.actor.org_id) {
    return NextResponse.json(
      buildNeedsYou({ tenants: [], charges: [], tickets: [], drafts: [], handoversToday: [] }),
      { headers: { "Cache-Control": "no-store" } },
    );
  }
  const orgId = auth.actor.org_id;
  const today = new Date().toISOString().slice(0, 10);

  // Landlord-scope: tenants/tickets/charges all funnel through tenants or
  // their tenancy. Drafts/handovers don't carry a tenant yet — unchanged.
  const scopeTenants = landlordScope(auth, "tenantsTable", { col: "id", paramIndex: 2, includeUnhoused: true });
  const scopeCharges = landlordScope(auth, "viaTenant", { col: "sc.tenant_id", paramIndex: 2 });
  const scopeTickets = landlordScope(auth, "viaTenant", { col: "tenant_id", paramIndex: 2 });
  // 125: cadence rows for every active tenant — the review date lives inside the
  // support-plan form's jsonb (DISTINCT ON picks the latest), and the wellbeing
  // check date is the newest sessions row with kind='wellbeing_check'.
  const scopeReviews = landlordScope(auth, "viaTenant", { col: "tf.tenant_id", paramIndex: 2 });
  const scopeWellbeing = landlordScope(auth, "viaTenant", { col: "t.id", paramIndex: 2 });
  try {
    const [tenants, charges, tickets, drafts, handovers, reviews, wellbeing] = await Promise.all([
      db().query<TenantRow>(
        `SELECT id, full_name, room_number, is_active, is_archived, housing_benefit_status, hb_claim_date, moved_in
         FROM tenants WHERE org_id = $1${scopeTenants.sql}`,
        [orgId, ...scopeTenants.params],
      ),
      db().query<ChargeRow>(
        `SELECT sc.tenant_id, sc.amount, sc.is_paid, sc.due_date
         FROM service_charges sc JOIN tenants t ON t.id = sc.tenant_id
         WHERE t.org_id = $1 AND sc.is_paid = false${scopeCharges.sql}`,
        [orgId, ...scopeCharges.params],
      ),
      db().query<TicketRow>(
        `SELECT id, room_number, issue_type, status, assigned_to, reported_by, created_at
         FROM maintenance_tickets WHERE org_id = $1 AND status NOT IN ('Resolved', 'Closed')${scopeTickets.sql}`,
        [orgId, ...scopeTickets.params],
      ),
      db().query<DraftRow>(
        `SELECT d.id, d.step, d.expires_at, d.machine_state
         FROM drafts d JOIN profiles p ON p.id = d.created_by
         WHERE p.org_id = $1 AND d.step >= 3`,
        [orgId],
      ),
      db().query<HandoverRow>(
        `SELECT id, shift_date FROM shift_handovers WHERE org_id = $1 AND shift_date = $2`,
        [orgId, today],
      ),
      // 144 — bug fix: tenant_forms.template_id is a UUID (FK to
      // form_templates.id); the string "reliance-support-plan" is the
      // form_templates.key. The original 125 query compared UUID to string
      // and Postgres threw "invalid input syntax for type uuid" on every
      // /api/needs-you call — blanking the dashboard's "Needs you today"
      // list for every signed-in user. Joining through form_templates fixes.
      db().query<ReviewRow>(
        `SELECT DISTINCT ON (tf.tenant_id) tf.tenant_id,
                (tf.data->>'review_date')::text AS review_date
           FROM tenant_forms tf
           JOIN tenants t        ON t.id  = tf.tenant_id
           JOIN form_templates ft ON ft.id = tf.template_id
          WHERE t.org_id = $1 AND ft.key = 'reliance-support-plan'
            AND t.is_active IS NOT FALSE AND t.is_archived IS NOT TRUE${scopeReviews.sql}
          ORDER BY tf.tenant_id, tf.updated_at DESC`,
        [orgId, ...scopeReviews.params],
      ),
      db().query<WellbeingRow>(
        `SELECT t.id AS tenant_id,
                (SELECT s.session_date::text FROM sessions s
                  WHERE s.tenant_id = t.id AND s.kind = 'wellbeing_check'
                  ORDER BY s.session_date DESC, s.created_at DESC LIMIT 1) AS last_check_date
           FROM tenants t
          WHERE t.org_id = $1 AND t.is_active IS NOT FALSE AND t.is_archived IS NOT TRUE${scopeWellbeing.sql}`,
        [orgId, ...scopeWellbeing.params],
      ),
    ]);

    return NextResponse.json(
      buildNeedsYou({
        tenants: tenants.rows,
        charges: charges.rows,
        tickets: tickets.rows,
        drafts: drafts.rows,
        handoversToday: handovers.rows,
        reviews: reviews.rows,
        wellbeing: wellbeing.rows,
      }),
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
});
