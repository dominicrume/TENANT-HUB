import { NextResponse } from "next/server";
import { db } from "@tenant-hub/db";
import { withRouteHandler } from "../../../lib/api-handler";
import { landlordScope } from "../../../lib/landlord-scope";
import { toSafeErrorMessage } from "../../../lib/safe-error";

export const dynamic = "force-dynamic";

export type NoteQuality = "red" | "amber" | "green";

function scoreNote(row: {
  notes: string | null;
  kind: string | null;
  attended: boolean | null;
  area_notes_count: number;
  mode: string | null;
}): { quality: NoteQuality; wordCount: number; reasons: string[] } {
  const text = (row.notes ?? "").trim();
  const wordCount = text ? text.split(/\s+/).filter(Boolean).length : 0;
  const reasons: string[] = [];

  if (row.attended === false) {
    reasons.push("Missed contact");
    return { quality: "red", wordCount, reasons };
  }

  const isSupport = row.kind === "support_session" || !row.kind;
  const targetMin = isSupport ? 120 : 25;
  const targetWarn = isSupport ? 50 : 10;

  if (wordCount < targetWarn) {
    reasons.push(`Short note (${wordCount} words — aim for ${targetMin}+)`);
  } else if (wordCount < targetMin) {
    reasons.push(`Brief detail (${wordCount} words — aim for ${targetMin}+)`);
  }

  if (isSupport && row.area_notes_count === 0) {
    reasons.push("No support plan area notes linked");
  }
  if (!row.mode) {
    reasons.push("Contact mode not recorded");
  }

  if (wordCount < targetWarn || (isSupport && row.area_notes_count === 0 && wordCount < targetMin)) {
    return { quality: "red", wordCount, reasons };
  }
  if (reasons.length > 0) {
    return { quality: "amber", wordCount, reasons };
  }
  return { quality: "green", wordCount, reasons: ["Meets detail & coverage standard"] };
}

/**
 * GET /api/notes — Manager QA inbox across all support sessions & wellbeing checks.
 * Scoped to org_id and active landlord_id. Computes deterministic note quality
 * (red / amber / green) so managers can triage thin Housing Benefit evidence
 * before an audit.
 */
export const GET = withRouteHandler({ resource: "sessions", action: "read" }, async (req, _ctx, auth) => {
  if (!auth.actor.org_id) return NextResponse.json({ notes: [], summary: { total: 0, red: 0, amber: 0, green: 0, missed: 0 } });

  const url = new URL(req.url);
  const limitParam = Number(url.searchParams.get("limit") ?? "100");
  const limit = Number.isFinite(limitParam) && limitParam > 0 && limitParam <= 250 ? limitParam : 100;

  try {
    const params: unknown[] = [auth.actor.org_id];
    const scope = landlordScope(auth, "viaTenant", { col: "s.tenant_id", paramIndex: 2 });
    params.push(...scope.params);
    let workerFilterSql = "";
    if (auth.actor.user_role === "support_worker") {
      params.push(auth.actor.user_id);
      workerFilterSql = ` AND s.entered_by = $${params.length}`;
    }
    params.push(limit);

    const r = await db().query<{
      id: string;
      tenant_id: string;
      tenant_name: string;
      address: string | null;
      room_number: string | null;
      session_date: string;
      session_type: string | null;
      kind: string | null;
      mode: string | null;
      attended: boolean | null;
      everything_ok: boolean | null;
      duration_minutes: number | null;
      notes: string | null;
      entered_by: string | null;
      entered_by_name: string | null;
      created_at: string;
      area_notes_count: string;
    }>(
      `SELECT s.id, s.tenant_id, t.full_name AS tenant_name, t.address, t.room_number,
              s.session_date, s.session_type, s.kind, s.mode, s.attended, s.everything_ok,
              s.duration_minutes, s.notes, s.entered_by, s.entered_by_name, s.created_at,
              (SELECT COUNT(*) FROM session_area_notes an WHERE an.session_id = s.id) AS area_notes_count
       FROM sessions s
       JOIN tenants t ON t.id = s.tenant_id
       WHERE t.org_id = $1${scope.sql}${workerFilterSql}
       ORDER BY s.created_at DESC
       LIMIT $${params.length}`,
      params,
    );

    const summary = { total: r.rows.length, red: 0, amber: 0, green: 0, missed: 0 };
    const notes = r.rows.map((row) => {
      const areaCount = Number(row.area_notes_count) || 0;
      const scored = scoreNote({
        notes: row.notes,
        kind: row.kind,
        attended: row.attended,
        area_notes_count: areaCount,
        mode: row.mode,
      });
      summary[scored.quality]++;
      if (row.attended === false) summary.missed++;
      return {
        id: row.id,
        tenantId: row.tenant_id,
        tenantName: row.tenant_name,
        location: [row.address, row.room_number ? `Room ${row.room_number}` : null].filter(Boolean).join(" · ") || null,
        sessionDate: row.session_date,
        kind: row.kind ?? "support_session",
        sessionType: row.session_type,
        mode: row.mode,
        attended: row.attended,
        everythingOk: row.everything_ok,
        durationMinutes: row.duration_minutes,
        notes: row.notes ?? "",
        recordedBy: row.entered_by_name ?? "Staff",
        createdAt: row.created_at,
        areaNotesCount: areaCount,
        quality: scored.quality,
        wordCount: scored.wordCount,
        reasons: scored.reasons,
      };
    });

    return NextResponse.json({ notes, summary }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
});
