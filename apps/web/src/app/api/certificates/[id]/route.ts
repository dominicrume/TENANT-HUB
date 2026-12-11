import { NextResponse } from "next/server";
import { db, writeWithAudit } from "@tenant-hub/db";
import { CertificateSchema } from "@tenant-hub/validation";
import { withRouteHandler } from "../../../../lib/api-handler";
import { toSafeErrorMessage } from "../../../../lib/safe-error";
import { isPropertyInScope } from "../../../../lib/landlord-scope";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/certificates/[id] — edit an existing certificate's issuer /
 * dates / responsibility (migration 074). All fields optional; a null
 * writes a null. The Paperwork page uses this to let managers fill in
 * the issuer and ownership on a cert that was auto-created by a request.
 */
const PatchSchema = CertificateSchema.pick({
  issued_on: true, expires_on: true, document_url: true,
  issuer_name: true, issuer_contact: true, responsibility: true,
}).partial();

export const PATCH = withRouteHandler({ resource: "compliance", action: "update" }, async (req, { params }: { params: { id: string } }, auth) => {
  if (!auth.actor.org_id) return NextResponse.json({ error: "No organisation on this account" }, { status: 400 });
  const body = await req.json().catch(() => null);
  const parsed = PatchSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json({ error: "Invalid certificate", issues: parsed.error.issues }, { status: 422 });

  try {
    const row = (await db().query<{ property_id: string }>(
      "SELECT property_id FROM certificates WHERE id = $1 AND org_id = $2",
      [params.id, auth.actor.org_id],
    )).rows[0];
    if (!row) return NextResponse.json({ error: "Certificate not found" }, { status: 404 });

    const inScope = await isPropertyInScope((sql, p) => db().query(sql, p), auth, row.property_id);
    if (!inScope) return NextResponse.json({ error: "Certificate not found" }, { status: 404 });

    const { data } = await writeWithAudit({
      table: "certificates",
      record: { id: params.id, ...parsed.data } as Record<string, unknown>,
      action: "UPDATE",
      org_id: auth.actor.org_id,
      ...auth.actor,
    });
    return NextResponse.json(data);
  } catch (err) {
    console.error("[certificates/[id]:PATCH]", err);
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
});
