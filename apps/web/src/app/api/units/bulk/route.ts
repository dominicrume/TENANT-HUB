import { NextResponse } from "next/server";
import { db, writeWithAudit } from "@tenant-hub/db";
import { withRouteHandler } from "../../../../lib/api-handler";
import { isPropertyInScope } from "../../../../lib/landlord-scope";
import { toSafeErrorMessage } from "../../../../lib/safe-error";

/**
 * POST /api/units/bulk — Matlub's October 2026 ask (BUILD_PLAN M8 follow-on,
 * 112). Adding an HMO with 10 rooms used to be 10 separate POSTs and 10
 * separate audit writes. Now one request, N units, N audit rows (writeWithAudit
 * is called once per unit so the hash chain stays per-row).
 *
 * Body:
 *   { property_id: UUID, references: string[] }        — explicit room names
 *   OR { property_id: UUID, count: number, prefix?: string, start?: number }
 *     — generate "Room 1", "Room 2", … or "<prefix> N" for N=start..start+count-1
 *
 * Rules:
 *   - count/references capped at 50 (sanity bound; nothing should bulk-add that
 *     many at once, and a typo on 500 would be a bad day).
 *   - Dupe room references ON THIS PROPERTY are silently skipped (idempotent;
 *     re-running after a partial failure doesn't duplicate), but reported in
 *     the response so the user knows how many landed.
 *   - Landlord-scope guard: a session scoped to A can't bulk-add into B.
 */
const MAX_BULK = 50;

export const POST = withRouteHandler(
  { resource: "properties", action: "create" },
  async (req, _ctx, auth) => {
    if (!auth.actor.org_id) return NextResponse.json({ error: "No organisation on this account" }, { status: 400 });

    const body = (await req.json().catch(() => null)) as {
      property_id?: string;
      references?: string[];
      count?: number;
      prefix?: string;
      start?: number;
      unit_class?: string;
    } | null;
    if (!body?.property_id) return NextResponse.json({ error: "property_id required" }, { status: 422 });

    const inScope = await isPropertyInScope(
      (sql, params) => db().query(sql, params),
      auth,
      body.property_id,
    );
    if (!inScope) return NextResponse.json({ error: "Property not found" }, { status: 404 });

    // Resolve the list of references to insert.
    let refs: string[] = [];
    if (Array.isArray(body.references) && body.references.length > 0) {
      refs = body.references.map((r) => String(r).trim()).filter(Boolean);
    } else if (typeof body.count === "number" && body.count > 0) {
      const prefix = (body.prefix ?? "Room").trim() || "Room";
      const start = typeof body.start === "number" && body.start >= 1 ? Math.floor(body.start) : 1;
      for (let i = 0; i < body.count; i++) refs.push(`${prefix} ${start + i}`);
    } else {
      return NextResponse.json({ error: "Supply either references[] or count+prefix." }, { status: 422 });
    }

    if (refs.length === 0) return NextResponse.json({ error: "No rooms to create." }, { status: 422 });
    if (refs.length > MAX_BULK) {
      return NextResponse.json({ error: `Up to ${MAX_BULK} rooms per bulk add. Split into smaller batches.` }, { status: 422 });
    }

    const unitClass = typeof body.unit_class === "string" ? body.unit_class : "supported";

    // Fetch existing references on this property so we can skip dupes silently.
    const existing = await db().query<{ reference: string }>(
      "SELECT reference FROM units WHERE property_id = $1 AND org_id = $2",
      [body.property_id, auth.actor.org_id],
    );
    const existingSet = new Set(existing.rows.map((r) => r.reference.toLowerCase()));

    const created: string[] = [];
    const skipped: string[] = [];
    try {
      for (const reference of refs) {
        if (existingSet.has(reference.toLowerCase())) {
          skipped.push(reference);
          continue;
        }
        await writeWithAudit({
          table: "units",
          record: {
            property_id: body.property_id,
            reference,
            unit_class: unitClass,
            org_id: auth.actor.org_id,
          } as Record<string, unknown>,
          action: "CREATE",
          org_id: auth.actor.org_id,
          ...auth.actor,
        });
        created.push(reference);
        existingSet.add(reference.toLowerCase());
      }
      return NextResponse.json({ created, skipped, createdCount: created.length, skippedCount: skipped.length });
    } catch (err) {
      console.error("[units/bulk:POST]", err);
      return NextResponse.json(
        { error: toSafeErrorMessage(err), created, skipped, createdCount: created.length, skippedCount: skipped.length },
        { status: 500 },
      );
    }
  },
);
