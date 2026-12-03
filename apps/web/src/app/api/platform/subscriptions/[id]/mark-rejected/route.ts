import { NextResponse } from "next/server";
import { db, writeWithAudit } from "@tenant-hub/db";
import { withRouteHandler } from "../../../../../../lib/api-handler";
import { isPlatformOwner } from "../../../../../../lib/user-admin";

export const dynamic = "force-dynamic";

/**
 * POST /api/platform/subscriptions/[id]/mark-rejected — see sibling route's
 * header. The Stripe-side refund stays a deliberate human step in Stripe's
 * own dashboard; this call only hides the row from the pending inbox and
 * records the reason the owner typed in.
 */
export const POST = withRouteHandler({ resource: "sessions", action: "update" }, async (req, { params }: { params: { id: string } }, auth) => {
  if (!isPlatformOwner(auth.actor)) {
    return NextResponse.json({ error: "Not permitted" }, { status: 403 });
  }
  const id = params.id;
  if (!id) return NextResponse.json({ error: "Missing id" }, { status: 400 });

  const body = (await req.json().catch(() => ({}))) as { reason?: string };
  const reason = (body.reason ?? "").slice(0, 500);

  // 109 / F11 — see sibling mark-approved route for why the raw UPDATE was
  // wrong. Rejecting a paying customer must land in the audit chain.
  const existing = await db().query<{ id: string; status: string }>(
    "SELECT id, status FROM pending_subscriptions WHERE id = $1 LIMIT 1",
    [id],
  );
  if (!existing.rows[0]) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (existing.rows[0].status !== "pending") {
    return NextResponse.json({ error: "Not found or already handled" }, { status: 404 });
  }

  await writeWithAudit({
    table: "pending_subscriptions",
    record: {
      id,
      status: "rejected",
      rejected_at: new Date().toISOString(),
      rejected_reason: reason || null,
    } as Record<string, unknown>,
    action: "UPDATE",
    org_id: auth.actor.org_id,
    ...auth.actor,
  });
  return NextResponse.json({ ok: true });
});
