/**
 * /api/hb-claims — list + create HB claims (migration 076).
 *
 * The one question the business runs on: did BCC pay what we invoiced for
 * this tenant? Before this route there was no answer in the system; HB
 * status was a flag, not a reconciliation.
 *
 * Scoping follows the rent_payments shape exactly:
 *   - no org_id column on the table; org scope goes through
 *     `tenant_id IN (SELECT id FROM tenants WHERE org_id = ...)`.
 *   - landlord scope goes through the shared `viaTenant` helper so the
 *     top-bar landlord switcher is honoured without this route knowing
 *     the tenancy/unit/property joins by heart.
 *   - every write goes through writeWithAudit (H1).
 */
import { NextResponse } from "next/server";
import { db, writeWithAudit } from "@tenant-hub/db";
import { CreateHBClaimSchema } from "@tenant-hub/validation";
import { can } from "@tenant-hub/auth";
import { getApiAuth } from "../../../lib/api-auth";
import { toSafeErrorMessage } from "../../../lib/safe-error";
import { landlordScope, isTenantInScope } from "../../../lib/landlord-scope";

export const dynamic = "force-dynamic";

/** GET /api/hb-claims?tenant_id=[id] — list claims for one tenant, newest first. */
export async function GET(req: Request) {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!auth.actor.org_id) return NextResponse.json([]);

  // Rent payments route treats this as read via service_charges permission;
  // mirror that so support workers (who can see rent) can also see HB claims.
  if (!can(auth.actor.user_role, "service_charges", "read")) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }

  const url = new URL(req.url);
  const tenantId = url.searchParams.get("tenant_id") ?? url.searchParams.get("tenantId");

  const params: unknown[] = [auth.actor.org_id];
  let sql =
    "SELECT * FROM hb_claims WHERE tenant_id IN (SELECT id FROM tenants WHERE org_id = $1)";
  if (tenantId) {
    params.push(tenantId);
    sql += ` AND tenant_id = $${params.length}`;
  }
  const scope = landlordScope(auth, "viaTenant", {
    col: "tenant_id",
    paramIndex: params.length + 1,
  });
  sql += scope.sql;
  params.push(...scope.params);
  sql += " ORDER BY claim_month DESC, created_at DESC";

  try {
    const r = await db().query(sql, params);
    return NextResponse.json(r.rows);
  } catch (err) {
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
}

/** POST /api/hb-claims — open a new claim (H1 write through writeWithAudit). */
export async function POST(req: Request) {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!auth.actor.org_id) {
    return NextResponse.json({ error: "No organisation on this account" }, { status: 400 });
  }
  if (!can(auth.actor.user_role, "service_charges", "create")) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = CreateHBClaimSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.issues },
      { status: 422 },
    );
  }

  // Landlord-scope write guard — the same pattern as rent-payments POST.
  const inScope = await isTenantInScope(
    (sql, p) => db().query(sql, p),
    auth,
    parsed.data.tenant_id,
  );
  if (!inScope) {
    return NextResponse.json(
      { error: "That tenant is not in your active landlord's portfolio." },
      { status: 403 },
    );
  }

  try {
    const { data } = await writeWithAudit({
      table: "hb_claims",
      record: { ...parsed.data, created_by: auth.actor.user_id } as Record<string, unknown>,
      action: "CREATE",
      tenant_id: parsed.data.tenant_id,
      org_id: auth.actor.org_id,
      ...auth.actor,
    });
    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    // UNIQUE (tenant_id, claim_month) — a nicer 409 beats the generic 500 the
    // client would otherwise get when staff try to log the same month twice.
    const msg = toSafeErrorMessage(err, "Unknown error");
    if (/hb_claims_tenant_id_claim_month_key|duplicate key/i.test(String(err))) {
      return NextResponse.json(
        { error: "A claim for that tenant/month already exists." },
        { status: 409 },
      );
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
