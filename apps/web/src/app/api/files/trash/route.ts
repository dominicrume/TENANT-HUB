/**
 * /api/files/trash — the admin trash view behind /paperwork/trash
 * (migration 077, commit 166).
 *
 * Lists every soft-deleted file across all four metadata tables
 * (tenant_documents / property_documents / landlord_documents / entity_media)
 * whose deleted_at falls inside the 90-day retention window. The lazy
 * sweep in /api/files/upload hard-deletes anything older than that.
 *
 * Admin-only: the "one wrong click" this feature guards against would
 * otherwise let the same role that deleted the row see the backup. Only
 * an admin — the role that already approves user changes and owns the
 * org — gets to restore. Non-admin callers get 403.
 */
import { NextResponse } from "next/server";
import { db, listTrashedFiles } from "@tenant-hub/db";
import { getApiAuth } from "../../../../lib/api-auth";
import { toSafeErrorMessage } from "../../../../lib/safe-error";

export const dynamic = "force-dynamic";

export async function GET() {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!auth.actor.org_id) return NextResponse.json({ error: "No organisation on this account" }, { status: 400 });
  if (auth.actor.user_role !== "admin") return NextResponse.json({ error: "Admin only" }, { status: 403 });

  try {
    const items = await listTrashedFiles(db(), auth.actor.org_id);
    return NextResponse.json({ items }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
}
