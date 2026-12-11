import { NextResponse } from "next/server";
import { db, writeWithAudit } from "@tenant-hub/db";
import { generateToken, hashToken } from "@tenant-hub/auth";
import { withRouteHandler } from "../../../../../lib/api-handler";
import { toSafeErrorMessage } from "../../../../../lib/safe-error";
import { sendLandlordCertificateRequest } from "../../../../../lib/resend";
import { publicOrigin } from "../../../../../lib/google-oauth";
import { isPropertyInScope } from "../../../../../lib/landlord-scope";

export const dynamic = "force-dynamic";

/**
 * POST /api/certificates/[id]/request — ask the landlord for a certificate
 * (migration 074, 2026-12-11).
 *
 * The problem this solves: the Paperwork page used to show 81 identical
 * red cells with only "Upload" — if the landlord owns getting the cert
 * done (as they do for gas safety, EICR, EPC), the manager had nowhere to
 * go. This route gives one click: resolve cert &rarr; property &rarr; landlord,
 * generate a 72h one-shot upload token, email the landlord, record the
 * chase. The landlord clicks the button in the email and uploads the
 * cert at `/landlord-upload/cert/{token}` &mdash; no login.
 *
 * Mode is `request` (first ask) or `chase` (reminder before expiry) &mdash;
 * same flow, different email copy.
 */
export const POST = withRouteHandler({ resource: "compliance", action: "update" }, async (req, { params }: { params: { id: string } }, auth) => {
  if (!auth.actor.org_id) return NextResponse.json({ error: "No organisation on this account" }, { status: 400 });
  const body = await req.json().catch(() => ({})) as { mode?: "request" | "chase" };
  const mode: "request" | "chase" = body.mode === "chase" ? "chase" : "request";

  try {
    // Resolve the cert to its property and the property's landlord in one go.
    const certRow = (await db().query<{
      id: string; property_id: string; responsibility: string;
      property_name: string; landlord_id: string | null; landlord_name: string | null; landlord_email: string | null;
      cert_name: string;
    }>(
      `SELECT c.id, c.property_id, c.responsibility,
              p.name AS property_name,
              l.id AS landlord_id, l.name AS landlord_name, l.contact_email AS landlord_email,
              ct.name AS cert_name
         FROM certificates c
         JOIN properties p ON p.id = c.property_id
         JOIN certificate_types ct ON ct.id = c.certificate_type_id
    LEFT JOIN landlords l ON l.id = p.landlord_id
        WHERE c.id = $1 AND c.org_id = $2`,
      [params.id, auth.actor.org_id],
    )).rows[0];
    if (!certRow) return NextResponse.json({ error: "Certificate not found" }, { status: 404 });

    // Landlord-scope: the property must be in the active landlord's portfolio.
    const inScope = await isPropertyInScope((sql, p) => db().query(sql, p), auth, certRow.property_id);
    if (!inScope) return NextResponse.json({ error: "Certificate not found" }, { status: 404 });

    // A cert with responsibility=managing_agent is the field team's job to
    // upload directly. Asking the landlord for it would be the wrong signal,
    // so block it with a message the UI can show rather than a raw 403.
    if (certRow.responsibility === "managing_agent") {
      return NextResponse.json({ error: "This certificate sits with the managing agent - upload it directly rather than requesting from the landlord." }, { status: 422 });
    }

    if (!certRow.landlord_id) {
      return NextResponse.json({ error: `${certRow.property_name} has no landlord on file — set one on the property page first.` }, { status: 400 });
    }
    if (!certRow.landlord_email) {
      return NextResponse.json({ error: `Landlord ${certRow.landlord_name ?? ""} has no email on file — add one on the landlord page first.` }, { status: 400 });
    }

    // One-shot token, hashed at rest, 72h window. Property-documents (052)
    // use 14 days; a certificate chase is a sharper ask so we tighten the
    // window — the landlord either sends it today-ish or we chase again.
    const token = generateToken();
    const expiresAt = new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString();
    await writeWithAudit({
      table: "certificates",
      record: {
        id: params.id,
        upload_token_hash: hashToken(token),
        upload_token_expires_at: expiresAt,
        last_chased_at: new Date().toISOString(),
      } as Record<string, unknown>,
      action: "UPDATE",
      org_id: auth.actor.org_id,
      ...auth.actor,
    });

    const uploadUrl = `${publicOrigin(req)}/landlord-upload/cert/${token}`;
    const sent = await sendLandlordCertificateRequest(
      certRow.landlord_email,
      certRow.landlord_name ?? "there",
      certRow.cert_name,
      certRow.property_name,
      auth.actor.user_name,
      uploadUrl,
      mode,
    );
    if (!sent) {
      // The chase is only "real" if the email actually left. If Resend
      // refused it (no API key in dev, bad address, etc.), the row still
      // carries last_chased_at — surface the failure to the caller so the
      // UI can tell the user the landlord was NOT notified.
      return NextResponse.json({ error: "Could not send the email. Please try again, or chase the landlord another way." }, { status: 502 });
    }

    return NextResponse.json({
      sent: true,
      to: certRow.landlord_email,
      expires_at: expiresAt,
      mode,
    }, { status: 200 });
  } catch (err) {
    console.error("[certificates/[id]/request:POST]", err);
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
});
