/**
 * Server-side SecureDbGateway implementation injected into packages/ai.
 *
 * 110 / M7 — rewritten off the Supabase RLS-scoped client onto the pg driver.
 * On Railway the superuser pool bypasses RLS entirely, so "RLS-respecting"
 * stopped being true the day we moved off Supabase. We enforce scope in the
 * gateway itself now: every read filters by `org_id` (and later landlord_id
 * where it matters) so the AI never sees cross-org data regardless of what
 * the caller asks for. H2 still holds — the AI never gets a raw DbClient or
 * an escape hatch, only the three methods on this gateway.
 */
import type { SecureDbGateway } from "@tenant-hub/ai";
import type { CanonicalTenant } from "@tenant-hub/validation";
import { db } from "@tenant-hub/db";
import type { Actor } from "./api-auth";

export function makeSecureGateway(actor: Actor): SecureDbGateway {
  const orgId = actor.org_id;

  return {
    async readTenants() {
      if (!orgId) return [];
      const r = await db().query<CanonicalTenant>(
        "SELECT * FROM tenants WHERE org_id = $1 AND is_active = true AND is_archived = false",
        [orgId],
      );
      return r.rows;
    },

    async readSessions(tenantId: string) {
      if (!orgId) return [];
      // Scope by org_id too — the tenantId alone could be any org's; the
      // join ensures the tenant actually belongs to this caller's org.
      const r = await db().query<{ id: string; session_type: string; session_date: string; notes: string }>(
        `SELECT s.id, s.session_type, s.session_date, s.notes
           FROM sessions s JOIN tenants t ON t.id = s.tenant_id
          WHERE s.tenant_id = $1 AND t.org_id = $2
          ORDER BY s.created_at DESC`,
        [tenantId, orgId],
      );
      return r.rows;
    },

    async enqueueProposal(proposal) {
      // AI may only PROPOSE — never write directly (H2). There is no proposals
      // table in the current schema, so we log the intent. A future migration
      // can persist this to an ai_proposals review queue.
      console.info("[ai-proposal]", JSON.stringify(proposal));
    },
  };
}
