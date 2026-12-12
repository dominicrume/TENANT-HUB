import { NextResponse } from "next/server";
import { db, writeWithAudit, writeAudit } from "@tenant-hub/db";
import { SessionCreateSchema } from "@tenant-hub/validation";
import { can } from "@tenant-hub/auth";
import { getApiAuth } from "../../../lib/api-auth";
import { toSafeErrorMessage } from "../../../lib/safe-error";
import { landlordScope, isTenantInScope } from "../../../lib/landlord-scope";

/**
 * GET /api/sessions?tenantId=[id]  — sessions for a tenant.
 * GET /api/sessions?thisWeek=true  — sessions created in the last 7 days.
 * sessions has no org_id of its own — scoped via its tenant (replacing what
 * Supabase RLS, org_sessions_read / visible_tenant_ids(), scoped implicitly).
 */
export async function GET(req: Request) {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!auth.actor.org_id) return NextResponse.json([]);

  const url = new URL(req.url);
  const tenantId = url.searchParams.get("tenantId");
  const thisWeek = url.searchParams.get("thisWeek") === "true";

  try {
    const params: unknown[] = [auth.actor.org_id];
    let sql = `SELECT s.* FROM sessions s JOIN tenants t ON t.id = s.tenant_id WHERE t.org_id = $1`;
    if (tenantId) {
      params.push(tenantId);
      sql += ` AND s.tenant_id = $${params.length}`;
    }
    if (thisWeek) {
      const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      params.push(sevenDaysAgo);
      sql += ` AND s.created_at >= $${params.length}`;
    }
    // Landlord-scope: restrict to sessions whose tenant sits in the active landlord's portfolio.
    const scope = landlordScope(auth, "viaTenant", { col: "s.tenant_id", paramIndex: params.length + 1 });
    sql += scope.sql;
    params.push(...scope.params);
    sql += ` ORDER BY s.created_at DESC`;

    const r = await db().query(sql, params);
    return NextResponse.json(r.rows);
  } catch (err) {
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
}

/** POST /api/sessions — create a session via writeWithAudit (H1). */
export async function POST(req: Request) {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });

  if (!can(auth.actor.user_role, "sessions", "create")) {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = SessionCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Validation failed", issues: parsed.error.issues }, { status: 422 });
  }

  // Landlord-scope write guard.
  const inScope = await isTenantInScope((sql, p) => db().query(sql, p), auth, parsed.data.tenant_id);
  if (!inScope) return NextResponse.json({ error: "That tenant is not in your active landlord's portfolio." }, { status: 403 });

  try {
    // 114 — strip area_notes from the row we write; it lands in a sibling
    // table after the session is created. Session writeWithAudit still gets
    // the full canonical set it already knew about (plus kind/mode/attended/
    // everything_ok/duration_minutes from migration 071).
    const { area_notes: areaNotes, ...sessionRecord } = parsed.data as typeof parsed.data & { area_notes?: Array<{ objective_id: string; notes: string }> };
    const { data } = await writeWithAudit({
      table: "sessions",
      record: {
        ...sessionRecord,
        entered_by: auth.actor.user_id,
        entered_by_name: auth.actor.user_name,
      } as Record<string, unknown>,
      action: "CREATE",
      tenant_id: parsed.data.tenant_id,
      ...auth.actor,
    });

    // Per-area notes for a support_session. One row per area touched this
    // session; a wellbeing_check won't carry any (frontend doesn't send any).
    const sessionId = (data as { id?: string }).id;
    if (sessionId && Array.isArray(areaNotes) && areaNotes.length > 0) {
      for (const an of areaNotes) {
        await writeWithAudit({
          table: "session_area_notes",
          record: {
            session_id: sessionId,
            objective_id: an.objective_id,
            notes: an.notes,
          } as Record<string, unknown>,
          action: "CREATE",
          tenant_id: parsed.data.tenant_id,
          ...auth.actor,
        });
      }
    }

    // 126 / 142 — Session ↔ Diary sync. The session row IS the source of
    // truth; the diary row is a read-through for the day grid (H3).
    //
    // 142 change: don't always INSERT a new diary row. First try to REUSE an
    // open diary 'meeting' for this tenant on this date — that way a staff
    // member who BOOKED an appointment on the diary, then logged a session,
    // sees the one appointment tick off (done_at) and gain a link to the
    // session, instead of two "support session" entries on the same day.
    // Only when no open meeting is found do we create a new diary entry.
    // Both paths back-link via sessions.diary_entry_id (migration 072).
    if (sessionId && auth.actor.org_id) {
      try {
        const kind = (parsed.data as { kind?: string }).kind ?? "support_session";
        const tR = await db().query<{ full_name: string }>(
          "SELECT full_name FROM tenants WHERE id = $1",
          [parsed.data.tenant_id],
        );
        const tenantName = tR.rows[0]?.full_name ?? "tenant";
        const label = kind === "wellbeing_check" ? "Wellbeing check" : "Support session";
        const sessionDate: string = (parsed.data as { session_date?: string }).session_date ?? new Date().toISOString().slice(0, 10);
        const duration = (parsed.data as { duration_minutes?: number }).duration_minutes ?? (kind === "wellbeing_check" ? 15 : 60);

        // Look for an open diary 'meeting' for this tenant on this date that
        // has no session link yet (idx_diary_open_meeting_by_tenant_date).
        const openR = await db().query<{ id: string }>(
          `SELECT id FROM diary_entries
            WHERE tenant_id = $1
              AND org_id = $2
              AND kind = 'meeting'
              AND session_id IS NULL
              AND done_at IS NULL
              AND starts_at::date = $3::date
            ORDER BY starts_at
            LIMIT 1`,
          [parsed.data.tenant_id, auth.actor.org_id, sessionDate],
        );
        const openDiaryId = openR.rows[0]?.id ?? null;

        if (openDiaryId) {
          // Reuse: tick it done, back-link, link the session back to the
          // diary too so both sides agree.
          await writeWithAudit({
            table: "diary_entries",
            record: { id: openDiaryId, done_at: new Date().toISOString(), session_id: sessionId } as Record<string, unknown>,
            action: "UPDATE",
            tenant_id: parsed.data.tenant_id,
            ...auth.actor,
          });
          await db().query(
            "UPDATE sessions SET diary_entry_id = $1 WHERE id = $2",
            [openDiaryId, sessionId],
          );
        } else {
          // No matching booking — create a fresh diary entry at noon on the
          // session date and link both ways.
          const startsAt = `${sessionDate}T12:00:00Z`;
          const endsAt = new Date(new Date(startsAt).getTime() + duration * 60_000).toISOString();
          const { data: diaryRow } = await writeWithAudit({
            table: "diary_entries",
            record: {
              org_id: auth.actor.org_id,
              kind: "meeting",
              title: `${label} · ${tenantName}`,
              starts_at: startsAt,
              ends_at: endsAt,
              tenant_id: parsed.data.tenant_id,
              done_at: new Date().toISOString(),
              session_id: sessionId,
              created_by: auth.actor.user_name || auth.actor.user_id || "system",
            } as Record<string, unknown>,
            action: "CREATE",
            tenant_id: parsed.data.tenant_id,
            ...auth.actor,
          });
          const diaryId = (diaryRow as { id?: string } | null)?.id;
          if (diaryId) {
            await db().query(
              "UPDATE sessions SET diary_entry_id = $1 WHERE id = $2",
              [diaryId, sessionId],
            );
          }
        }
      } catch (err) {
        // 167 / F2 — the session is already committed, but the diary mirror
        // write failed. Record it in the audit log so a silent sync stall
        // doesn't vanish; writeAudit is best-effort and won't rethrow.
        await writeAudit({
          tenantId: parsed.data.tenant_id,
          kind: "sessions_diary_sync",
          summary: "session→diary sync failed",
          payload: { direction: "session_to_diary", sessionId, err: String(err) },
          userId: auth.actor.user_id,
          userName: auth.actor.user_name,
          userRole: auth.actor.user_role,
          recordId: sessionId,
          tableName: "sessions",
        });
      }
    }

    return NextResponse.json(data, { status: 201 });
  } catch (err) {
    const message = toSafeErrorMessage(err, "Unknown error");
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
