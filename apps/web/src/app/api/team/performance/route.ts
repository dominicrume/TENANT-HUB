import { NextResponse } from "next/server";
import { db } from "@tenant-hub/db";
import { withRouteHandler } from "../../../../lib/api-handler";
import { landlordScope } from "../../../../lib/landlord-scope";
import { toSafeErrorMessage } from "../../../../lib/safe-error";

export const dynamic = "force-dynamic";

type Period = "today" | "week" | "last_week" | "month" | "all";

function periodBounds(period: Period): { start: Date | null; end: Date | null } {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (period === "today") return { start: startOfToday, end: null };
  if (period === "week") {
    const day = startOfToday.getDay();
    const diffToMon = day === 0 ? 6 : day - 1;
    const mon = new Date(startOfToday);
    mon.setDate(mon.getDate() - diffToMon);
    return { start: mon, end: null };
  }
  if (period === "last_week") {
    const day = startOfToday.getDay();
    const diffToMon = day === 0 ? 6 : day - 1;
    const thisMon = new Date(startOfToday);
    thisMon.setDate(thisMon.getDate() - diffToMon);
    const lastMon = new Date(thisMon);
    lastMon.setDate(lastMon.getDate() - 7);
    return { start: lastMon, end: thisMon };
  }
  if (period === "month") {
    return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: null };
  }
  return { start: null, end: null };
}

/**
 * GET /api/team/performance?period=week — Manager Team & Performance console.
 * Returns staff members in the org grouped with their activity counts
 * (support sessions, wellbeing checks, missed contacts, unique tenants seen,
 * last active timestamp) for the requested window.
 */
export const GET = withRouteHandler({ resource: "sessions", action: "read" }, async (req, _ctx, auth) => {
  if (auth.actor.user_role !== "admin" && auth.actor.user_role !== "manager") {
    return NextResponse.json({ error: "Permission denied" }, { status: 403 });
  }
  if (!auth.actor.org_id) return NextResponse.json({ members: [] });

  const url = new URL(req.url);
  const rawPeriod = url.searchParams.get("period") ?? "week";
  const period: Period =
    rawPeriod === "today" || rawPeriod === "week" || rawPeriod === "last_week" || rawPeriod === "month" || rawPeriod === "all"
      ? rawPeriod
      : "week";

  const { start, end } = periodBounds(period);

  try {
    const orgId = auth.actor.org_id;
    const staffR = await db().query<{
      id: string;
      full_name: string;
      email: string;
      role: string;
      created_at: string;
    }>(
      `SELECT id, full_name, email, role, created_at
       FROM profiles
       WHERE org_id = $1 AND role IN ('admin', 'manager', 'support_worker', 'contractor')
       ORDER BY full_name ASC`,
      [orgId],
    );

    const sessionParams: unknown[] = [orgId];
    const scope = landlordScope(auth, "viaTenant", { col: "s.tenant_id", paramIndex: 2 });
    sessionParams.push(...scope.params);
    let dateSql = "";
    if (start) {
      sessionParams.push(start.toISOString());
      dateSql += ` AND s.created_at >= $${sessionParams.length}`;
    }
    if (end) {
      sessionParams.push(end.toISOString());
      dateSql += ` AND s.created_at < $${sessionParams.length}`;
    }

    const sessionsR = await db().query<{
      entered_by: string | null;
      tenant_id: string;
      kind: string | null;
      attended: boolean | null;
      created_at: string;
    }>(
      `SELECT s.entered_by, s.tenant_id, s.kind, s.attended, s.created_at
       FROM sessions s
       JOIN tenants t ON t.id = s.tenant_id
       WHERE t.org_id = $1${scope.sql}${dateSql}`,
      sessionParams,
    );

    // Aggregate per staff profile id
    const stats = new Map<string, {
      supportSessions: number;
      wellbeingChecks: number;
      missed: number;
      tenantsSeen: Set<string>;
      lastActiveAt: string | null;
    }>();

    for (const s of sessionsR.rows) {
      if (!s.entered_by) continue;
      let entry = stats.get(s.entered_by);
      if (!entry) {
        entry = { supportSessions: 0, wellbeingChecks: 0, missed: 0, tenantsSeen: new Set(), lastActiveAt: null };
        stats.set(s.entered_by, entry);
      }
      if (s.attended === false) {
        entry.missed++;
      } else if (s.kind === "wellbeing_check") {
        entry.wellbeingChecks++;
      } else {
        entry.supportSessions++;
      }
      entry.tenantsSeen.add(s.tenant_id);
      if (!entry.lastActiveAt || s.created_at > entry.lastActiveAt) {
        entry.lastActiveAt = s.created_at;
      }
    }

    const activeTenantsR = await db().query<{ count: string }>(
      `SELECT COUNT(*) AS count FROM tenants WHERE org_id = $1 AND is_active = true`,
      [orgId],
    );
    const totalActiveTenants = Number(activeTenantsR.rows[0]?.count ?? 0);

    const members = staffR.rows.map((m) => {
      const st = stats.get(m.id);
      return {
        id: m.id,
        fullName: m.full_name,
        email: m.email,
        role: m.role,
        createdAt: m.created_at,
        supportSessions: st?.supportSessions ?? 0,
        wellbeingChecks: st?.wellbeingChecks ?? 0,
        missed: st?.missed ?? 0,
        tenantsSeen: st?.tenantsSeen.size ?? 0,
        lastActiveAt: st?.lastActiveAt ?? null,
      };
    });

    return NextResponse.json({ period, totalActiveTenants, members }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
});
