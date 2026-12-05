import { NextResponse } from "next/server";
import { db, writeWithAudit } from "@tenant-hub/db";
import { TenantPatchSchema } from "@tenant-hub/validation";
import { can } from "@tenant-hub/auth";
import { getApiAuth, latestAuditHash } from "../../../../lib/api-auth";
import { toSafeErrorMessage } from "../../../../lib/safe-error";
import { landlordScope } from "../../../../lib/landlord-scope";

interface Params {
  params: { id: string };
}

/**
 * GET /api/tenants/[id] — single tenant. Scoped by org_id (packages/db),
 * replacing what Supabase RLS (org_tenants_read) used to scope implicitly.
 */
export async function GET(_req: Request, { params }: Params) {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });

  if (!can(auth.actor.user_role, "tenants", "read")) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }
  if (!auth.actor.org_id) return NextResponse.json({ error: "Tenant not found or access denied" }, { status: 404 });

  try {
    // Landlord-scope: when the session is scoped to a landlord, only a tenant whose
    // active tenancy sits in that landlord's portfolio is reachable by URL. 404
    // (not 403) so a wrong-landlord URL poke tells the viewer nothing.
    const scope = landlordScope(auth, "tenantsTable", { col: "id", paramIndex: 3, includeUnhoused: true });
    const r = await db().query(`SELECT * FROM tenants WHERE id = $1 AND org_id = $2${scope.sql}`, [params.id, auth.actor.org_id, ...scope.params]);
    const data = r.rows[0];
    if (!data) return NextResponse.json({ error: "Tenant not found or access denied" }, { status: 404 });
    // 119 — surface housing status so the tenant page can render a "Not housed
    // yet — place them in a room" CTA when needed. One extra read; the UI
    // doesn't need the full tenancy, just "are they housed / where".
    const housed = await db().query<{ unit_ref: string; property_name: string; property_id: string }>(
      `SELECT u.reference AS unit_ref, p.name AS property_name, p.id AS property_id
         FROM tenancies ty
         JOIN units u ON u.id = ty.unit_id
         JOIN properties p ON p.id = u.property_id
        WHERE ty.tenant_id = $1 AND ty.status = 'active'
        LIMIT 1`,
      [params.id],
    );
    const housing = housed.rows[0]
      ? { is_housed: true, unit_reference: housed.rows[0].unit_ref, property_name: housed.rows[0].property_name, property_id: housed.rows[0].property_id }
      : { is_housed: false };
    return NextResponse.json({ ...data, _housing: housing });
  } catch (err) {
    console.error("[tenants/[id]:GET]", err);
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
}

/** PATCH /api/tenants/[id] — update via writeWithAudit (H1). */
export async function PATCH(req: Request, { params }: Params) {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });

  if (!can(auth.actor.user_role, "tenants", "update")) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }
  if (!auth.actor.org_id) return NextResponse.json({ error: "Tenant not found or access denied" }, { status: 404 });

  const body = await req.json().catch(() => null);
  const parsed = TenantPatchSchema.safeParse({ ...body, id: params.id });
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Validation failed", issues: parsed.error.issues },
      { status: 422 },
    );
  }

  try {
    // Confirm the tenant belongs to this organisation before anything else,
    // and fetch current NOK fields to detect changes below — replacing what
    // Supabase RLS (org_tenants_read) used to scope implicitly.
    const scope = landlordScope(auth, "tenantsTable", { col: "id", paramIndex: 3, includeUnhoused: true });
    const currentR = await db().query<{ nok_name: string | null; nok_phone: string | null }>(
      `SELECT nok_name, nok_phone FROM tenants WHERE id = $1 AND org_id = $2${scope.sql}`,
      [params.id, auth.actor.org_id, ...scope.params],
    );
    const currentTenant = currentR.rows[0];
    if (!currentTenant) return NextResponse.json({ error: "Tenant not found or access denied" }, { status: 404 });

    // Removed: free-text room_number collision check (104 / A2). Previously
    // SELECT COUNT(*) FROM tenants WHERE room_number = $2 — see sibling route
    // comment for why that was wrong. Uniqueness lives on tenancies via
    // migration 051, not on tenants.room_number which is just a label.

    const prev = await latestAuditHash(params.id);

    // 109 / F18 + F19 — the strip-HB-fields block that lived here was the
    // smoking gun for the "Please fix: hb_document_url, HB Reference Number,
    // HB Claim Date" screenshots Rume kept seeing (2026-10-28). Comment said
    // "migration 20260623 not applied to production" — but migration
    // 20260623_housing_benefit_fields.sql IS applied on Railway (context.md
    // confirms). Stripping the three fields meant the user saw ✓ Saved while
    // nothing was written — the exact "silent 401 save" failure CLAUDE.md
    // names as the reason this codebase exists. Worse (F19): the hash chain
    // then hashed the STRIPPED record, breaking H4 (signature no longer
    // binds the submitted data). Fixed by writing parsed.data unchanged.

    const { data } = await writeWithAudit({
      table: "tenants",
      record: parsed.data as Record<string, unknown>,
      action: "UPDATE",
      prev_hash: prev,
      ...auth.actor,
    });

    // Next of Kin Alert Trigger
    if (currentTenant && ('nok_name' in parsed.data || 'nok_phone' in parsed.data)) {
      const newName = 'nok_name' in parsed.data ? parsed.data.nok_name : currentTenant.nok_name;
      const newPhone = 'nok_phone' in parsed.data ? parsed.data.nok_phone : currentTenant.nok_phone;

      const isChanged = (newName !== currentTenant.nok_name) || (newPhone !== currentTenant.nok_phone);
      
      if (isChanged && (newName || newPhone)) {
        const message = `Automated Next of Kin Alert: NOK details updated to ${newName || "Unknown"} (${newPhone || "Unknown"}).`;
        
        // Actually send via Twilio if available
        if (newPhone) {
          const twilioClient = (process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN)
            ? require("twilio")(process.env.TWILIO_ACCOUNT_SID, process.env.TWILIO_AUTH_TOKEN)
            : null;

          if (twilioClient && process.env.TWILIO_PHONE_NUMBER) {
            try {
              await twilioClient.messages.create({
                body: message,
                from: process.env.TWILIO_PHONE_NUMBER,
                to: newPhone
              });
              // Previously logged the phone number verbatim — removed 109 so phone
              // PII doesn't land in Railway logs. The audit/communications row is
              // the record of send; stdout is for ops signal, not identifiers.
              console.log("Successfully sent NOK SMS");
            } catch (err) {
              console.error("Twilio SMS send error for NOK alert:", err);
            }
          }
        }

        await writeWithAudit({
          table: "communications",
          record: {
            org_id: auth.actor.org_id,
            tenant_id: params.id,
            channel: "SMS",
            message_type: "System Alert",
            content: message,
            sent_by: "System",
          } as Record<string, unknown>,
          action: "CREATE",
          tenant_id: params.id,
          ...auth.actor,
        });
      }
    }

    return NextResponse.json(data);
  } catch (err) {
    console.error("[tenants/[id]:PATCH]", err);
    const message = toSafeErrorMessage(err, "Unknown error");
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

/** DELETE /api/tenants/[id] — soft delete (is_archived = true). Never hard delete. */
export async function DELETE(_req: Request, { params }: Params) {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });

  if (!can(auth.actor.user_role, "tenants", "delete")) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }
  if (!auth.actor.org_id) return NextResponse.json({ error: "Tenant not found or access denied" }, { status: 404 });

  try {
    const scope = landlordScope(auth, "tenantsTable", { col: "id", paramIndex: 3, includeUnhoused: true });
    const existing = await db().query(`SELECT id FROM tenants WHERE id = $1 AND org_id = $2${scope.sql}`, [params.id, auth.actor.org_id, ...scope.params]);
    if (!existing.rows[0]) return NextResponse.json({ error: "Tenant not found or access denied" }, { status: 404 });

    const prev = await latestAuditHash(params.id);
    const { data } = await writeWithAudit({
      table: "tenants",
      record: { id: params.id, is_archived: true } as Record<string, unknown>,
      action: "DELETE",
      prev_hash: prev,
      ...auth.actor,
    });
    return NextResponse.json(data);
  } catch (err) {
    console.error("[tenants/[id]:DELETE]", err);
    const message = toSafeErrorMessage(err, "Unknown error");
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
