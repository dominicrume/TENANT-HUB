/**
 * /api/hb-claims/[id] — record a receipt (PATCH) or delete (admin only).
 *
 * PATCH is the "BCC paid, log the receipt" path used by the Tenant HB card's
 * "Record a receipt" button. It accepts received_amount_pence + received_at,
 * and optionally notes / bcc_reference / claim_amount_pence for corrections.
 * All go through writeWithAudit (H1) so the audit chain records who recorded
 * what receipt and when.
 *
 * DELETE is admin-only — claims are financial records, so hard delete is
 * meant for mis-entered rows (wrong tenant, wrong month), not routine
 * tidying. No soft-delete column; the audit log already remembers.
 */
import { NextResponse } from "next/server";
import { db, writeWithAudit } from "@tenant-hub/db";
import { UpdateHBClaimSchema } from "@tenant-hub/validation";
import { can } from "@tenant-hub/auth";
import { getApiAuth } from "../../../../lib/api-auth";
import { toSafeErrorMessage } from "../../../../lib/safe-error";
import { isTenantInScope } from "../../../../lib/landlord-scope";

export const dynamic = "force-dynamic";

async function loadRow(
  id: string,
  orgId: string,
): Promise<{ id: string; tenant_id: string } | null> {
  const r = await db().query<{ id: string; tenant_id: string }>(
    `SELECT c.id, c.tenant_id FROM hb_claims c
      WHERE c.id = $1
        AND c.tenant_id IN (SELECT id FROM tenants WHERE org_id = $2)`,
    [id, orgId],
  );
  return r.rows[0] ?? null;
}

export async function PATCH(req: Request, { params }: { params: { id: string } }) {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!auth.actor.org_id) {
    return NextResponse.json({ error: "No organisation on this account" }, { status: 400 });
  }
  if (!can(auth.actor.user_role, "service_charges", "update")) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = UpdateHBClaimSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.issues },
      { status: 422 },
    );
  }

  try {
    const row = await loadRow(params.id, auth.actor.org_id);
    if (!row) return NextResponse.json({ error: "Claim not found" }, { status: 404 });

    // Landlord-scope: a cross-landlord poke must return 404 (same shape as
    // "doesn't exist") so no information leaks about rows outside scope.
    const inScope = await isTenantInScope(
      (sql, p) => db().query(sql, p),
      auth,
      row.tenant_id,
    );
    if (!inScope) return NextResponse.json({ error: "Claim not found" }, { status: 404 });

    const { data } = await writeWithAudit({
      table: "hb_claims",
      record: { id: row.id, ...parsed.data } as Record<string, unknown>,
      action: "UPDATE",
      tenant_id: row.tenant_id,
      org_id: auth.actor.org_id,
      ...auth.actor,
    });
    return NextResponse.json(data);
  } catch (err) {
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
}

export async function DELETE(_req: Request, { params }: { params: { id: string } }) {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!auth.actor.org_id) {
    return NextResponse.json({ error: "No organisation on this account" }, { status: 400 });
  }
  // Admin-only — financial records.
  if (auth.actor.user_role !== "admin") {
    return NextResponse.json({ error: "Only admin can delete claims" }, { status: 403 });
  }

  try {
    const row = await loadRow(params.id, auth.actor.org_id);
    if (!row) return NextResponse.json({ error: "Claim not found" }, { status: 404 });

    const inScope = await isTenantInScope(
      (sql, p) => db().query(sql, p),
      auth,
      row.tenant_id,
    );
    if (!inScope) return NextResponse.json({ error: "Claim not found" }, { status: 404 });

    await db().query("DELETE FROM hb_claims WHERE id = $1", [row.id]);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
}
