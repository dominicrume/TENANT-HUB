import { NextResponse } from "next/server";
import { db, verifyDocumentChain } from "@tenant-hub/db";
import { can } from "@tenant-hub/auth";
import { getApiAuth } from "../../../../../lib/api-auth";
import { toSafeErrorMessage } from "../../../../../lib/safe-error";
import { isTenantInScope } from "../../../../../lib/landlord-scope";

export const dynamic = "force-dynamic";

/**
 * GET /api/tenants/[id]/doc-chain — verify the signed-document hash chain
 * for one tenant (migration 078, H4). Returns `{ valid, brokenAt?, entries }`
 * so the tenant page can render the integrity panel + per-link table in a
 * single round-trip. Landlord-scoped and RBAC-gated like every other
 * tenant-scoped read.
 */
export async function GET(_req: Request, { params }: { params: { id: string } }) {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!auth.actor.org_id) return NextResponse.json({ error: "No organisation on this account" }, { status: 400 });
  if (!can(auth.actor.user_role, "tenants", "read")) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }

  try {
    // Confirm the tenant is in this org AND the active landlord's scope.
    const inScope = await isTenantInScope((sql, p) => db().query(sql, p), auth, params.id);
    if (!inScope) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const result = await verifyDocumentChain(params.id);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
}
