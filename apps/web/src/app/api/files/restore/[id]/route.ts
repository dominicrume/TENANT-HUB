/**
 * /api/files/restore/[id] — POST undeletes a soft-deleted file
 * (migration 077, commit 166).
 *
 * Path shape: parked under /restore/[id] rather than [id]/restore because
 * the sibling blob route already owns the first dynamic slot as [blobId];
 * Next.js refuses two different slug names at the same level of the tree.
 *
 * Takes a `table` query parameter, one of entity_media / tenant_documents /
 * property_documents / landlord_documents — the admin trash view hands this
 * back on each row so we don't have to infer it from the id.
 *
 * Conflict policy (chosen, not the alternative): if the row was soft-
 * deleted as part of a replace (replaced_by_file_id set and still alive),
 * we return 409 Conflict rather than silently un-deleting and leaving the
 * same slot with two live rows. The admin can hard-pick which to keep by
 * taking the newer one out first — that's a clearer trail than letting
 * two "live" copies coexist as duplicates. The alternative path (mark
 * both live as duplicates) was considered; this one won because it does
 * not need the trash view to teach the user what "duplicate" means, and
 * because a restore is almost always answering "the delete was wrong",
 * not "I actually want both of these on file". — Rume, commit 166.
 *
 * Admin-only. The hash chain's UPDATE entry records who restored and when.
 */
import { NextResponse } from "next/server";
import { db, writeWithAudit, findTrashedRow } from "@tenant-hub/db";
import { getApiAuth } from "../../../../../lib/api-auth";
import { toSafeErrorMessage } from "../../../../../lib/safe-error";
import { isUuid } from "../../../../../lib/files-auth";

export const dynamic = "force-dynamic";

type Table = "entity_media" | "tenant_documents" | "property_documents" | "landlord_documents";
const TABLES: Table[] = ["entity_media", "tenant_documents", "property_documents", "landlord_documents"];

export async function POST(req: Request, { params }: { params: { id: string } }) {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!auth.actor.org_id) return NextResponse.json({ error: "No organisation on this account" }, { status: 400 });
  if (auth.actor.user_role !== "admin") return NextResponse.json({ error: "Admin only" }, { status: 403 });

  const table = new URL(req.url).searchParams.get("table") as Table | null;
  if (!table || !TABLES.includes(table) || !isUuid(params.id)) {
    return NextResponse.json({ error: "table and id are required" }, { status: 400 });
  }

  try {
    const row = await findTrashedRow(db(), table, params.id, auth.actor.org_id);
    if (!row) return NextResponse.json({ error: "Not found in trash" }, { status: 404 });

    // Beyond the 90-day retention window the row still exists until the
    // sweep runs, but the admin UI never showed it in trash — refuse to
    // restore something the retention clock has already run out on.
    const deletedAt = new Date(row.deletedAt).getTime();
    if (Date.now() - deletedAt > 90 * 24 * 60 * 60 * 1000) {
      return NextResponse.json({ error: "Retention window has passed (90 days)" }, { status: 410 });
    }

    // Conflict: a newer file now occupies the slot this row was replacing.
    // Refusing beats silently resurrecting a duplicate (see header note).
    if (row.replacedByFileId) {
      const scopeCol = table === "tenant_documents"
        ? "d.tenant_id IN (SELECT id FROM tenants WHERE org_id = $2)"
        : "d.org_id = $2";
      const live = await db().query(
        `SELECT 1 FROM ${table} d WHERE d.id = $1 AND ${scopeCol} AND d.deleted_at IS NULL`,
        [row.replacedByFileId, auth.actor.org_id]);
      if ((live.rowCount ?? 0) > 0) {
        return NextResponse.json({
          error: "A newer version exists — remove it first, or contact support.",
          conflict: "replaced_by_live",
        }, { status: 409 });
      }
    }

    const record: Record<string, unknown> = {
      id: params.id,
      deleted_at: null,
      deleted_by: null,
      replaced_by_file_id: null,
    };
    await writeWithAudit({
      table,
      record,
      action: "UPDATE",
      org_id: auth.actor.org_id,
      ...(table === "tenant_documents" ? { tenant_id: undefined } : {}),
      ...auth.actor,
    });
    return NextResponse.json({ ok: true, restored: true });
  } catch (err) {
    console.error("[files/restore]", err);
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
}
