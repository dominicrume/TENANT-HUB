/**
 * /api/reports/monthly-council — the monthly report BCC wants, in one call.
 *
 * Before 165, this report was per-tenant: pick one tenant, pick one month,
 * generate one page. Monthly council reporting needs every tenant at once,
 * with HB claimed vs received, support hours, voids, and totals so the whole
 * month can be attached to one email to BCC and one email to accounts.
 *
 * The query is intentionally one JSON shape consumed by two surfaces:
 *   - the bulk-report page (/reports/monthly-council): renders the table
 *     and the per-property voids strip.
 *   - the CSV export (same URL, &format=csv): dumps rows + totals.
 *
 * Voids are computed per ROOM (unit), not per tenant: days in the month
 * where the room had no active tenancy. That's the only honest definition
 * — a tenant-less day is a day the room cost us money without earning any.
 */
import { NextResponse } from "next/server";
import { db } from "@tenant-hub/db";
import { getApiAuth } from "../../../../lib/api-auth";
import { toSafeErrorMessage } from "../../../../lib/safe-error";
import { landlordScope } from "../../../../lib/landlord-scope";

export const dynamic = "force-dynamic";

/** Pence to pound-string (two decimals), no currency symbol — for CSV. */
function penceToPoundStr(p: number | null | undefined): string {
  if (p === null || p === undefined) return "";
  return (Number(p) / 100).toFixed(2);
}

function parseMonth(input: string | null): { start: string; next: string; label: string } | null {
  if (!input) return null;
  const m = /^(\d{4})-(\d{2})(?:-01)?$/.exec(input);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  if (mo < 1 || mo > 12) return null;
  const start = `${y}-${String(mo).padStart(2, "0")}-01`;
  const nY = mo === 12 ? y + 1 : y;
  const nM = mo === 12 ? 1 : mo + 1;
  const next = `${nY}-${String(nM).padStart(2, "0")}-01`;
  return {
    start,
    next,
    label: new Date(start).toLocaleDateString("en-GB", { month: "long", year: "numeric" }),
  };
}

/** Days in [a, b) — pure int, no tz drift because both are YYYY-MM-DD strings. */
function daysBetween(a: string, b: string): number {
  const d1 = new Date(a + "T00:00:00Z").getTime();
  const d2 = new Date(b + "T00:00:00Z").getTime();
  return Math.max(0, Math.round((d2 - d1) / 86400000));
}

/** Overlap in days between tenancy [start,end) and month [mStart,mEnd). */
function overlapDays(
  tStart: string | null,
  tEnd: string | null,
  mStart: string,
  mEnd: string,
): number {
  const s = tStart && tStart > mStart ? tStart : mStart;
  const e = tEnd && tEnd < mEnd ? tEnd : mEnd;
  if (e <= s) return 0;
  return daysBetween(s, e);
}

interface ReportRow {
  tenant_id: string;
  tenant_name: string;
  dob: string | null;
  nino: string | null;
  property_id: string | null;
  property_name: string | null;
  unit_id: string | null;
  room_reference: string | null;
  hb_claimed_pence: number;
  hb_received_pence: number;
  variance_pence: number;
  support_minutes: number;
  support_hours: number; // decimal rounded to 2
  voids_days: number; // per the row's room
}

interface PropertyVoid {
  property_id: string;
  property_name: string;
  total_days: number;
  void_days: number;
  occupied_days: number;
}

interface ReportPayload {
  month: string;
  month_label: string;
  landlord_id: string | null;
  landlord_name: string | null;
  rows: ReportRow[];
  property_voids: PropertyVoid[];
  totals: {
    hb_claimed_pence: number;
    hb_received_pence: number;
    variance_pence: number;
    support_hours: number;
    voids_days: number;
  };
}

export async function GET(req: Request) {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });
  if (!auth.actor.org_id) {
    return NextResponse.json({ error: "No organisation on this account" }, { status: 400 });
  }
  const orgId = auth.actor.org_id;

  const url = new URL(req.url);
  const monthRaw = url.searchParams.get("month");
  const landlordFilter = url.searchParams.get("landlord_id");
  const format = url.searchParams.get("format");

  const month = parseMonth(monthRaw);
  if (!month) {
    return NextResponse.json({ error: "month must be YYYY-MM or YYYY-MM-01" }, { status: 400 });
  }
  const { start, next, label } = month;
  const monthDays = daysBetween(start, next);

  try {
    // 1) Every tenant in the org whose tenancy overlaps this month, with their
    //    primary unit/property. One row per tenancy; we group by tenant below.
    //    Landlord scope applies either when the top-bar switcher sets one, or
    //    when the caller explicitly filters by landlord_id.
    const params: unknown[] = [orgId, start, next];
    let tenantSql = `
      SELECT t.id              AS tenant_id,
             t.full_name       AS tenant_name,
             t.dob             AS dob,
             t.nino            AS nino,
             p.id              AS property_id,
             p.name            AS property_name,
             p.landlord_id     AS landlord_id,
             u.id              AS unit_id,
             u.reference       AS room_reference,
             ty.start_date     AS tenancy_start,
             ty.end_date       AS tenancy_end,
             ty.status         AS tenancy_status
        FROM tenants t
        LEFT JOIN tenancies ty
               ON ty.tenant_id = t.id
              AND (ty.end_date IS NULL OR ty.end_date >= $2)
              AND (ty.start_date IS NULL OR ty.start_date < $3)
        LEFT JOIN units u      ON u.id = ty.unit_id
        LEFT JOIN properties p ON p.id = u.property_id
       WHERE t.org_id = $1
         AND COALESCE(t.is_archived, FALSE) = FALSE
    `;
    // Apply top-bar landlord scope (via tenancies). If the caller has ALSO
    // asked for a specific landlord, intersect — both must match.
    const scope = landlordScope(auth, "tenantsTable", {
      col: "t.id",
      paramIndex: params.length + 1,
    });
    tenantSql += scope.sql;
    params.push(...scope.params);

    if (landlordFilter) {
      params.push(landlordFilter);
      tenantSql += ` AND p.landlord_id = $${params.length}`;
    }
    tenantSql += " ORDER BY p.name NULLS LAST, u.reference NULLS LAST, t.full_name";

    const tenantRows = await db().query<{
      tenant_id: string;
      tenant_name: string;
      dob: string | null;
      nino: string | null;
      property_id: string | null;
      property_name: string | null;
      landlord_id: string | null;
      unit_id: string | null;
      room_reference: string | null;
      tenancy_start: string | null;
      tenancy_end: string | null;
      tenancy_status: string | null;
    }>(tenantSql, params);

    const tenantIds = Array.from(new Set(tenantRows.rows.map((r) => r.tenant_id)));
    const propertyIds = Array.from(
      new Set(tenantRows.rows.map((r) => r.property_id).filter((x): x is string => !!x)),
    );

    // 2) HB claims for the month, by tenant.
    const hbMap = new Map<string, { claimed: number; received: number }>();
    if (tenantIds.length > 0) {
      const hbRes = await db().query<{
        tenant_id: string;
        claim_amount_pence: string;
        received_amount_pence: string | null;
      }>(
        `SELECT tenant_id, claim_amount_pence, received_amount_pence
           FROM hb_claims
          WHERE tenant_id = ANY($1::uuid[])
            AND claim_month = $2`,
        [tenantIds, start],
      );
      for (const r of hbRes.rows) {
        const cur = hbMap.get(r.tenant_id) ?? { claimed: 0, received: 0 };
        cur.claimed += Number(r.claim_amount_pence) || 0;
        cur.received += Number(r.received_amount_pence) || 0;
        hbMap.set(r.tenant_id, cur);
      }
    }

    // 3) Support minutes for the month, by tenant.
    const supportMap = new Map<string, number>();
    if (tenantIds.length > 0) {
      const sRes = await db().query<{ tenant_id: string; minutes: string }>(
        `SELECT tenant_id, COALESCE(SUM(duration_minutes), 0)::text AS minutes
           FROM sessions
          WHERE tenant_id = ANY($1::uuid[])
            AND session_date >= $2
            AND session_date <  $3
            AND duration_minutes IS NOT NULL
          GROUP BY tenant_id`,
        [tenantIds, start, next],
      );
      for (const r of sRes.rows) supportMap.set(r.tenant_id, Number(r.minutes) || 0);
    }

    // 4) Voids per room: for every unit in every property we touched, sum the
    //    days in the month without an active tenancy. If a property has zero
    //    rows above (vacant all month, in-scope) we still want it in the
    //    voids rollup — so pull every unit in the in-scope properties.
    const voidMap = new Map<string, number>(); // unit_id -> void days
    const propVoid = new Map<string, { property_name: string; occupied: number; units: number }>();
    if (propertyIds.length > 0) {
      const uRes = await db().query<{
        unit_id: string;
        property_id: string;
        property_name: string;
      }>(
        `SELECT u.id AS unit_id, p.id AS property_id, p.name AS property_name
           FROM units u
           JOIN properties p ON p.id = u.property_id
          WHERE u.org_id = $1
            AND p.id = ANY($2::uuid[])`,
        [orgId, propertyIds],
      );
      // Occupied days for each unit = sum of overlap with tenancies in the month.
      const tRes = await db().query<{
        unit_id: string;
        start_date: string | null;
        end_date: string | null;
      }>(
        `SELECT unit_id, start_date, end_date
           FROM tenancies
          WHERE org_id = $1
            AND unit_id = ANY($2::uuid[])
            AND (end_date IS NULL OR end_date >= $3)
            AND (start_date IS NULL OR start_date < $4)`,
        [orgId, uRes.rows.map((r) => r.unit_id), start, next],
      );
      const occupiedByUnit = new Map<string, number>();
      for (const t of tRes.rows) {
        const days = overlapDays(t.start_date, t.end_date, start, next);
        occupiedByUnit.set(t.unit_id, (occupiedByUnit.get(t.unit_id) ?? 0) + days);
      }
      for (const u of uRes.rows) {
        const occ = Math.min(monthDays, occupiedByUnit.get(u.unit_id) ?? 0);
        const voidDays = Math.max(0, monthDays - occ);
        voidMap.set(u.unit_id, voidDays);
        const prev =
          propVoid.get(u.property_id) ?? {
            property_name: u.property_name,
            occupied: 0,
            units: 0,
          };
        prev.occupied += occ;
        prev.units += 1;
        propVoid.set(u.property_id, prev);
      }
    }

    // 5) Compose the report rows, one per tenant (not per tenancy — if a
    //    tenant moved rooms mid-month we report the latest tenancy's room,
    //    which is almost always the right UI choice for a monthly roll-up).
    const seen = new Set<string>();
    const rows: ReportRow[] = [];
    for (const r of tenantRows.rows) {
      if (seen.has(r.tenant_id)) continue;
      seen.add(r.tenant_id);
      const hb = hbMap.get(r.tenant_id) ?? { claimed: 0, received: 0 };
      const supportMinutes = supportMap.get(r.tenant_id) ?? 0;
      const voids = r.unit_id ? voidMap.get(r.unit_id) ?? 0 : 0;
      rows.push({
        tenant_id: r.tenant_id,
        tenant_name: r.tenant_name,
        dob: r.dob,
        nino: r.nino,
        property_id: r.property_id,
        property_name: r.property_name,
        unit_id: r.unit_id,
        room_reference: r.room_reference,
        hb_claimed_pence: hb.claimed,
        hb_received_pence: hb.received,
        variance_pence: hb.received - hb.claimed,
        support_minutes: supportMinutes,
        support_hours: Math.round((supportMinutes / 60) * 100) / 100,
        voids_days: voids,
      });
    }

    const property_voids: PropertyVoid[] = [];
    for (const [property_id, v] of propVoid) {
      const totalDays = v.units * monthDays;
      property_voids.push({
        property_id,
        property_name: v.property_name,
        total_days: totalDays,
        void_days: totalDays - v.occupied,
        occupied_days: v.occupied,
      });
    }
    property_voids.sort((a, b) => a.property_name.localeCompare(b.property_name));

    const totals = rows.reduce(
      (acc, r) => {
        acc.hb_claimed_pence += r.hb_claimed_pence;
        acc.hb_received_pence += r.hb_received_pence;
        acc.variance_pence += r.variance_pence;
        acc.support_hours += r.support_hours;
        acc.voids_days += r.voids_days;
        return acc;
      },
      { hb_claimed_pence: 0, hb_received_pence: 0, variance_pence: 0, support_hours: 0, voids_days: 0 },
    );
    totals.support_hours = Math.round(totals.support_hours * 100) / 100;

    // Landlord name (just for display / CSV header), if filtered.
    let landlord_name: string | null = null;
    if (landlordFilter) {
      const r = await db().query<{ name: string }>(
        "SELECT name FROM landlords WHERE id = $1 AND org_id = $2",
        [landlordFilter, orgId],
      );
      landlord_name = r.rows[0]?.name ?? null;
    } else if (auth.actor.landlord_id) {
      landlord_name = auth.actor.landlord_name ?? null;
    }

    const payload: ReportPayload = {
      month: start,
      month_label: label,
      landlord_id: landlordFilter ?? auth.actor.landlord_id ?? null,
      landlord_name,
      rows,
      property_voids,
      totals,
    };

    if (format === "csv") {
      return csvResponse(payload);
    }
    return NextResponse.json(payload);
  } catch (err) {
    console.error("[monthly-council:GET]", err);
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
}

/** CSV with proper RFC-4180 escaping: quotes, commas, newlines. */
export function csvEscape(v: unknown): string {
  if (v === null || v === undefined) return "";
  const s = String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function buildCsv(payload: ReportPayload): string {
  const headers = [
    "Tenant",
    "DOB",
    "NINO",
    "Property",
    "Room",
    "HB claimed (£)",
    "HB received (£)",
    "Variance (£)",
    "Support hours",
    "Voids (days)",
  ];
  const lines = [headers.map(csvEscape).join(",")];
  for (const r of payload.rows) {
    lines.push(
      [
        r.tenant_name,
        r.dob ?? "",
        r.nino ?? "",
        r.property_name ?? "",
        r.room_reference ?? "",
        penceToPoundStr(r.hb_claimed_pence),
        penceToPoundStr(r.hb_received_pence),
        penceToPoundStr(r.variance_pence),
        r.support_hours.toFixed(2),
        String(r.voids_days),
      ].map(csvEscape).join(","),
    );
  }
  // Totals row — visible at the bottom of the CSV (BCC reads this in Excel).
  lines.push(
    [
      "TOTAL",
      "",
      "",
      "",
      "",
      penceToPoundStr(payload.totals.hb_claimed_pence),
      penceToPoundStr(payload.totals.hb_received_pence),
      penceToPoundStr(payload.totals.variance_pence),
      payload.totals.support_hours.toFixed(2),
      String(payload.totals.voids_days),
    ].map(csvEscape).join(","),
  );
  return lines.join("\r\n") + "\r\n";
}

function csvResponse(payload: ReportPayload): Response {
  const csv = buildCsv(payload);
  const landlord =
    payload.landlord_name ? `-${payload.landlord_name.replace(/[^A-Za-z0-9_-]+/g, "_")}` : "";
  const filename = `monthly-council-${payload.month.slice(0, 7)}${landlord}.csv`;
  return new Response(csv, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
