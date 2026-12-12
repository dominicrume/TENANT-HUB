/**
 * /api/financials/close-month — close an org's financial month.
 *
 * Rume, 2026-12-12: the Financials page could already show "this month",
 * but nothing prevented a back-dated payment slipping into a prior month
 * an auditor considered closed. Migration 075 added the lock table and
 * the trigger that refuses writes into a closed month; this route is
 * the one place that writes rows into that table.
 *
 * POST  — admin only. Idempotent via the (org_id, period_month) unique
 *         constraint: a second close for the same month returns
 *         { alreadyLocked: true, lockedAt } with 200, so the UI can
 *         re-submit without surfacing a scary error.
 * GET   — any authenticated user in the org: the list of locked periods,
 *         so the Financials page can paint the "Locked on …" badge next
 *         to its month picker.
 *
 * The write goes through writeWithAudit (H1), with the lock row as its
 * record. That gives us the exact actor + hash chain we need when an
 * auditor asks "who closed November and when".
 */
import { NextResponse } from "next/server";
import { db, writeWithAudit } from "@tenant-hub/db";
import { CloseMonthRequestSchema } from "@tenant-hub/validation";
import { getApiAuth } from "../../../../lib/api-auth";
import { toSafeErrorMessage } from "../../../../lib/safe-error";

export const dynamic = "force-dynamic";

interface LockRow {
  id: string;
  org_id: string;
  period_month: string; // DATE comes back as "YYYY-MM-DD"
  locked_at: string;
  locked_by: string | null;
  note: string | null;
}

/** GET — list of locked periods for the authed user's org. */
export async function GET(_req: Request) {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!auth.actor.org_id) return NextResponse.json({ locks: [] });

  try {
    const r = await db().query<LockRow & { locked_by_name: string | null }>(
      `SELECT l.id, l.org_id,
              to_char(l.period_month, 'YYYY-MM-DD') AS period_month,
              l.locked_at,
              l.locked_by,
              l.note,
              p.full_name AS locked_by_name
         FROM financial_period_locks l
         LEFT JOIN profiles p ON p.id = l.locked_by
        WHERE l.org_id = $1
        ORDER BY l.period_month DESC`,
      [auth.actor.org_id],
    );
    return NextResponse.json(
      { locks: r.rows },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch (err) {
    console.error("[financials/close-month:GET]", err);
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
}

/** POST — close a month. Admin only. Idempotent. */
export async function POST(req: Request) {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });

  // Admin-only: closing a month has audit weight well beyond ordinary
  // financial edits, so we gate it at the role, not the RBAC matrix.
  if (auth.actor.user_role !== "admin") {
    return NextResponse.json({ error: "Only an organisation admin can close a month." }, { status: 403 });
  }
  if (!auth.actor.org_id) {
    return NextResponse.json({ error: "No organisation on this account" }, { status: 400 });
  }

  const body = await req.json().catch(() => null);
  const parsed = CloseMonthRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.issues }, { status: 422 });
  }
  const { period_month, note } = parsed.data;

  try {
    // Idempotency: look up first. The unique (org_id, period_month)
    // constraint is the authority — if two admins race, the second insert
    // will raise 23505 and we treat that as already-locked below.
    const existing = await db().query<LockRow>(
      `SELECT id,
              org_id,
              to_char(period_month, 'YYYY-MM-DD') AS period_month,
              locked_at,
              locked_by,
              note
         FROM financial_period_locks
        WHERE org_id = $1 AND period_month = $2::date`,
      [auth.actor.org_id, period_month],
    );
    if (existing.rows.length > 0) {
      const row = existing.rows[0]!;
      return NextResponse.json(
        { alreadyLocked: true, lockedAt: row.locked_at, lock: row },
        { status: 200 },
      );
    }

    const { data } = await writeWithAudit<Record<string, unknown>>({
      table: "financial_period_locks",
      record: {
        org_id: auth.actor.org_id,
        period_month,
        locked_by: auth.actor.user_id,
        note: note ?? null,
      },
      action: "CREATE",
      org_id: auth.actor.org_id,
      user_id: auth.actor.user_id,
      user_name: auth.actor.user_name,
      user_role: auth.actor.user_role,
      entry_method: "financials/close-month",
    });

    return NextResponse.json({ alreadyLocked: false, lock: data }, { status: 201 });
  } catch (err: unknown) {
    // 23505 = unique_violation: a sibling request won the race. Idempotent response.
    const code = (err as { code?: string } | null)?.code;
    if (code === "23505") {
      const again = await db().query<LockRow>(
        `SELECT id,
                org_id,
                to_char(period_month, 'YYYY-MM-DD') AS period_month,
                locked_at,
                locked_by,
                note
           FROM financial_period_locks
          WHERE org_id = $1 AND period_month = $2::date`,
        [auth.actor.org_id, period_month],
      );
      const row = again.rows[0];
      if (row) {
        return NextResponse.json(
          { alreadyLocked: true, lockedAt: row.locked_at, lock: row },
          { status: 200 },
        );
      }
    }
    console.error("[financials/close-month:POST]", err);
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
}
