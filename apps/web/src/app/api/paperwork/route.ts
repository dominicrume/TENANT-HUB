import { NextResponse } from "next/server";
import { db } from "@tenant-hub/db";
import { requiredCertificatesFor, certificateStatus, certBase } from "@tenant-hub/domain";
import type { AssetClass, UnitClass } from "@tenant-hub/validation";
import { withRouteHandler } from "../../../lib/api-handler";
import { toSafeErrorMessage } from "../../../lib/safe-error";
import { landlordScope } from "../../../lib/landlord-scope";

export const dynamic = "force-dynamic";

interface PropertyRow { id: string; name: string; asset_class: AssetClass; landlord_id: string | null; landlord_name: string | null }
interface UnitRow { property_id: string; unit_class: UnitClass }
interface CertTypeRow { id: string; name: string }
interface CertRow {
  id: string; property_id: string; certificate_type_id: string; name: string;
  expires_on: string | null; issued_on: string | null;
  issuer_name: string | null; issuer_contact: string | null;
  responsibility: "landlord" | "managing_agent";
  last_chased_at: string | null;
}

export interface PaperworkCell {
  name: string;
  certificateId: string | null;
  certificateTypeId: string | null;
  status: ReturnType<typeof certificateStatus>["status"];
  alert: ReturnType<typeof certificateStatus>["alert"];
  issuedOn: string | null;
  expiresOn: string | null;
  issuerName: string | null;
  issuerContact: string | null;
  responsibility: "landlord" | "managing_agent";
  lastChasedAt: string | null;
}
export interface PaperworkRow {
  propertyId: string;
  propertyName: string;
  assetClass: AssetClass;
  landlordId: string | null;
  landlordName: string | null;
  cells: PaperworkCell[];
}

/**
 * GET /api/paperwork — the certificate matrix: one row per home, one column
 * per certificate its asset class actually requires (@tenant-hub/domain's
 * requiredCertificatesFor — H13, the same rule compliance-watch computes its
 * alerts from, so this screen and the alerts it resolves can never disagree).
 */
export const GET = withRouteHandler({ resource: "compliance", action: "read" }, async (_req, _ctx, auth) => {
  if (!auth.actor.org_id) return NextResponse.json({ rows: [] }, { headers: { "Cache-Control": "no-store" } });
  const orgId = auth.actor.org_id;

  try {
    // certificate_types is a shared reference catalogue (no org_id column by
    // design — the list of UK statutory certificate kinds is the same for
    // every organisation), so it is read unscoped; every other table here
    // carries org_id and is filtered by it explicitly (replacing Supabase RLS).
    // Landlord-scope: everything (properties/units/certs) filters on landlord via properties.
    const scopeProp = landlordScope(auth, "direct", { col: "p.landlord_id", paramIndex: 2 });
    const scopeUnits = landlordScope(auth, "viaProperty", { col: "property_id", paramIndex: 2 });
    const scopeCerts = landlordScope(auth, "viaProperty", { col: "c.property_id", paramIndex: 2 });
    const [props, units, certTypes, certs] = await Promise.all([
      db().query<PropertyRow>(
        `SELECT p.id, p.name, p.asset_class, p.landlord_id, l.name AS landlord_name
           FROM properties p LEFT JOIN landlords l ON l.id = p.landlord_id
          WHERE p.org_id = $1${scopeProp.sql} ORDER BY p.name`,
        [orgId, ...scopeProp.params]),
      db().query<UnitRow>(`SELECT property_id, unit_class FROM units WHERE org_id = $1${scopeUnits.sql}`, [orgId, ...scopeUnits.params]),
      db().query<CertTypeRow>("SELECT id, name FROM certificate_types"),
      db().query<{
        id: string; property_id: string; certificate_type_id: string;
        expires_on: string | null; issued_on: string | null; name: string;
        issuer_name: string | null; issuer_contact: string | null;
        responsibility: "landlord" | "managing_agent";
        last_chased_at: string | null;
      }>(
        `SELECT c.id, c.property_id, c.certificate_type_id, c.expires_on, c.issued_on,
                c.issuer_name, c.issuer_contact, c.responsibility, c.last_chased_at,
                ct.name
         FROM certificates c JOIN certificate_types ct ON ct.id = c.certificate_type_id
         WHERE c.org_id = $1${scopeCerts.sql}`, [orgId, ...scopeCerts.params]),
    ]);

    const unitClassesByProperty = new Map<string, UnitClass[]>();
    for (const u of units.rows) unitClassesByProperty.set(u.property_id, [...(unitClassesByProperty.get(u.property_id) ?? []), u.unit_class]);
    const typeIdByName = new Map(certTypes.rows.map((t) => [certBase(t.name), t.id]));
    const certRows: CertRow[] = certs.rows.map((c) => ({
      id: c.id, property_id: c.property_id, certificate_type_id: c.certificate_type_id, name: c.name ?? "",
      expires_on: c.expires_on, issued_on: c.issued_on,
      issuer_name: c.issuer_name, issuer_contact: c.issuer_contact,
      responsibility: c.responsibility ?? "landlord",
      last_chased_at: c.last_chased_at,
    }));

    const rows: PaperworkRow[] = props.rows.map((p) => {
      const required = requiredCertificatesFor(p.asset_class, unitClassesByProperty.get(p.id) ?? []);
      const cells: PaperworkCell[] = required.map((name) => {
        const held = certRows
          .filter((c) => c.property_id === p.id && certBase(c.name) === certBase(name))
          .sort((a, b) => new Date(b.expires_on ?? 0).getTime() - new Date(a.expires_on ?? 0).getTime())[0];
        const status = certificateStatus(held?.expires_on ?? null);
        return {
          name,
          certificateId: held?.id ?? null,
          certificateTypeId: typeIdByName.get(certBase(name)) ?? null,
          status: status.status,
          alert: status.alert,
          issuedOn: held?.issued_on ?? null,
          expiresOn: held?.expires_on ?? null,
          issuerName: held?.issuer_name ?? null,
          issuerContact: held?.issuer_contact ?? null,
          responsibility: held?.responsibility ?? "landlord",
          lastChasedAt: held?.last_chased_at ?? null,
        };
      });
      return {
        propertyId: p.id, propertyName: p.name, assetClass: p.asset_class,
        landlordId: p.landlord_id, landlordName: p.landlord_name,
        cells,
      };
    });

    return NextResponse.json({ rows }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
});
