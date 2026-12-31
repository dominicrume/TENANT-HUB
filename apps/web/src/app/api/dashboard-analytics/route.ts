import { NextResponse } from "next/server";
import { db } from "@tenant-hub/db";
import { requiredCertificatesFor, certificateStatus, certBase } from "@tenant-hub/domain";
import type { AssetClass, UnitClass } from "@tenant-hub/validation";
import { withRouteHandler } from "../../../lib/api-handler";
import { toSafeErrorMessage } from "../../../lib/safe-error";
import { landlordScope } from "../../../lib/landlord-scope";

export const dynamic = "force-dynamic";

/**
 * GET /api/dashboard-analytics — the top-of-dashboard snapshot Matlub asked
 * for (2026-10-24 walkthrough): one picture of how the business is doing,
 * split into Occupancy (rooms filled / void, with the breakdown per
 * property) and Compliance (certificates missing or expiring, with the
 * list behind the number). Same facts the Paperwork matrix and
 * compliance-watch work from — never a separate derivation (H3).
 */
export const GET = withRouteHandler({ resource: "compliance", action: "read" }, async (_req, _ctx, auth) => {
  if (!auth.actor.org_id) {
    return NextResponse.json({
      occupancy: { rooms: 0, filled: 0, empty: 0, pct: 0, byProperty: [] },
      compliance: { required: 0, held: 0, missing: 0, expiringIn30: 0, issues: [] },
    }, { headers: { "Cache-Control": "no-store" } });
  }
  const org = auth.actor.org_id;

  // Landlord-scope: everything on the dashboard tiles filters down the chain.
  // Properties: direct. Units/certificates/tenancies: through properties/units.
  const propScope = landlordScope(auth, "direct", { col: "landlord_id", paramIndex: 2 });
  const viaProp = landlordScope(auth, "viaProperty", { col: "property_id", paramIndex: 2 });
  const viaProp2 = landlordScope(auth, "viaProperty", { col: "u.property_id", paramIndex: 2 });
  const certsScope = landlordScope(auth, "viaProperty", { col: "c.property_id", paramIndex: 2 });

  try {
    const [props, units, tenancies, certTypes, certs] = await Promise.all([
      db().query<{ id: string; name: string; asset_class: AssetClass }>(
        `SELECT id, name, asset_class FROM properties WHERE org_id = $1${propScope.sql} ORDER BY name`, [org, ...propScope.params]),
      db().query<{ id: string; property_id: string; unit_class: UnitClass }>(
        `SELECT id, property_id, unit_class FROM units WHERE org_id = $1${viaProp.sql}`, [org, ...viaProp.params]),
      db().query<{ unit_id: string; property_id: string | null }>(
        `SELECT ty.unit_id, u.property_id FROM tenancies ty JOIN units u ON u.id = ty.unit_id WHERE ty.org_id = $1 AND ty.status = 'active'${viaProp2.sql}`, [org, ...viaProp2.params]),
      db().query<{ id: string; name: string }>("SELECT id, name FROM certificate_types"),
      db().query<{ property_id: string; certificate_type_id: string; name: string; expires_on: string | null }>(
        `SELECT c.property_id, c.certificate_type_id, c.expires_on, ct.name
         FROM certificates c JOIN certificate_types ct ON ct.id = c.certificate_type_id
         WHERE c.org_id = $1${certsScope.sql}`, [org, ...certsScope.params]),
    ]);

    // Occupancy — a filled unit is one with an active tenancy.
    const unitsByProperty = new Map<string, string[]>();
    const classesByProperty = new Map<string, UnitClass[]>();
    for (const u of units.rows) {
      unitsByProperty.set(u.property_id, [...(unitsByProperty.get(u.property_id) ?? []), u.id]);
      classesByProperty.set(u.property_id, [...(classesByProperty.get(u.property_id) ?? []), u.unit_class]);
    }
    const filledUnits = new Set(tenancies.rows.map((t) => t.unit_id));
    let totalRooms = 0; let totalFilled = 0;
    const byProperty = props.rows.map((p) => {
      const uIds = unitsByProperty.get(p.id) ?? [];
      const filled = uIds.filter((id) => filledUnits.has(id)).length;
      totalRooms += uIds.length; totalFilled += filled;
      return { id: p.id, name: p.name, filled, total: uIds.length };
    }).sort((a, b) => (b.total - b.filled) - (a.total - a.filled) || a.name.localeCompare(b.name));

    // Compliance — walk every property's required cert list, check what's on file.
    type Issue = { propertyId: string; propertyName: string; certName: string; status: "missing" | "expired" | "expiring"; expiresOn: string | null };
    let required = 0, held = 0, missing = 0, expiring = 0;
    const issues: Issue[] = [];
    const now = new Date(new Date().toDateString());
    for (const p of props.rows) {
      const need = requiredCertificatesFor(p.asset_class, classesByProperty.get(p.id) ?? []);
      for (const name of need) {
        required++;
        const row = certs.rows
          .filter((c) => c.property_id === p.id && certBase(c.name) === certBase(name))
          .sort((a, b) => new Date(b.expires_on ?? 0).getTime() - new Date(a.expires_on ?? 0).getTime())[0];
        const st = certificateStatus(row?.expires_on ?? null);
        if (st.status === "valid") {
          held++;
          if (row?.expires_on) {
            const days = Math.ceil((new Date(row.expires_on).getTime() - now.getTime()) / 86400000);
            if (days <= 30) { expiring++; issues.push({ propertyId: p.id, propertyName: p.name, certName: name, status: "expiring", expiresOn: row.expires_on }); }
          }
        } else if (st.status === "expired") { missing++; issues.push({ propertyId: p.id, propertyName: p.name, certName: name, status: "expired", expiresOn: row?.expires_on ?? null }); }
        else { missing++; issues.push({ propertyId: p.id, propertyName: p.name, certName: name, status: "missing", expiresOn: null }); }
      }
    }
    issues.sort((a, b) => (a.status === "missing" ? 0 : a.status === "expired" ? 1 : 2) - (b.status === "missing" ? 0 : b.status === "expired" ? 1 : 2));

    return NextResponse.json({
      occupancy: {
        rooms: totalRooms,
        filled: totalFilled,
        empty: totalRooms - totalFilled,
        pct: totalRooms ? Math.round((totalFilled / totalRooms) * 100) : 0,
        byProperty,
      },
      compliance: { required, held, missing, expiringIn30: expiring, issues: issues.slice(0, 20) },
      support: await (async () => {
        try {
          const tenantScope = landlordScope(auth, "tenantsTable", { col: "t.id", paramIndex: 2 });
          const viaTenantScope = landlordScope(auth, "viaTenant", { col: "s.tenant_id", paramIndex: 2 });
          const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
          const [activeT, coveredT, recentS] = await Promise.all([
            db().query<{ count: string }>(
              `SELECT COUNT(*) AS count FROM tenants t WHERE t.org_id = $1 AND t.is_active = true${tenantScope.sql}`,
              [org, ...tenantScope.params],
            ),
            db().query<{ count: string }>(
              `SELECT COUNT(DISTINCT s.tenant_id) AS count
               FROM sessions s
               JOIN tenants t ON t.id = s.tenant_id
               WHERE t.org_id = $1 AND t.is_active = true AND s.created_at >= $${2 + viaTenantScope.params.length}${viaTenantScope.sql}`,
              [org, ...viaTenantScope.params, sevenDaysAgo],
            ),
            db().query<{
              id: string;
              tenant_id: string;
              tenant_name: string;
              kind: string | null;
              attended: boolean | null;
              entered_by_name: string | null;
              created_at: string;
            }>(
              `SELECT s.id, s.tenant_id, t.full_name AS tenant_name, s.kind, s.attended, s.entered_by_name, s.created_at
               FROM sessions s
               JOIN tenants t ON t.id = s.tenant_id
               WHERE t.org_id = $1${viaTenantScope.sql}
               ORDER BY s.created_at DESC
               LIMIT 10`,
              [org, ...viaTenantScope.params],
            ),
          ]);
          const activeCount = Number(activeT.rows[0]?.count ?? 0);
          const coveredCount = Number(coveredT.rows[0]?.count ?? 0);
          const pct = activeCount ? Math.round((coveredCount / activeCount) * 100) : 0;
          return {
            activeTenants: activeCount,
            coveredThisWeek: coveredCount,
            needSupport: Math.max(0, activeCount - coveredCount),
            pct,
            recentUpdates: recentS.rows.map((r) => ({
              id: r.id,
              tenantId: r.tenant_id,
              tenantName: r.tenant_name,
              kind: r.kind ?? "support_session",
              attended: r.attended,
              recordedBy: r.entered_by_name ?? "Staff",
              createdAt: r.created_at,
            })),
          };
        } catch (err) {
          console.error("[dashboard-analytics:support]", err);
          return { activeTenants: 0, coveredThisWeek: 0, needSupport: 0, pct: 0, recentUpdates: [] };
        }
      })(),
    }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[dashboard-analytics:GET]", err);
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
});
