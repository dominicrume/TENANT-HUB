import { NextResponse } from "next/server";
import { db, writeWithAudit, insertDocumentBlob, MAX_DOCUMENT_BYTES } from "@tenant-hub/db";
import { hashToken } from "@tenant-hub/auth";
import { toSafeErrorMessage } from "../../../../../lib/safe-error";
import { emit } from "../../../../../lib/webhooks";

export const dynamic = "force-dynamic";

/**
 * Landlord certificate upload link (migration 074) — the public half of a
 * certificate request. The landlord clicked the "Upload the certificate"
 * button in the request email; no account, no login. The token in the URL
 * is the only credential: hashed at rest, expires 72h after the request,
 * cleared on use.
 *
 * Mirrors /api/landlord-upload/[token] (property documents, migration 052)
 * but writes back to the certificates row — the issued/expires dates land
 * server-side as "today" and "today + default_validity_months" unless the
 * landlord fills them in on the upload page.
 */
const UPLOAD_ACTOR = { user_id: "", user_name: "System · landlord-upload (cert)", user_role: "system" } as const;

interface Pending {
  id: string;
  org_id: string;
  cert_name: string;
  property: string;
  landlord: string | null;
  default_validity_months: number;
  has_doc: boolean;
}

async function findPending(token: string): Promise<Pending | null> {
  const r = await db().query<Pending>(
    `SELECT c.id, c.org_id,
            ct.name AS cert_name, ct.default_validity_months,
            p.name AS property, l.name AS landlord,
            (c.document_url IS NOT NULL) AS has_doc
       FROM certificates c
       JOIN certificate_types ct ON ct.id = c.certificate_type_id
       JOIN properties p ON p.id = c.property_id
  LEFT JOIN landlords l ON l.id = p.landlord_id
      WHERE c.upload_token_hash = $1 AND c.upload_token_expires_at > NOW()`,
    [hashToken(token)]);
  return r.rows[0] ?? null;
}

export async function GET(_req: Request, { params }: { params: { token: string } }) {
  const row = await findPending(params.token);
  if (!row) return NextResponse.json({ error: "This upload link has expired or was already used." }, { status: 410 });
  return NextResponse.json({
    certificateType: row.cert_name,
    property: row.property,
    landlord: row.landlord,
    defaultValidityMonths: row.default_validity_months,
    done: row.has_doc,
  }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: Request, { params }: { params: { token: string } }) {
  const row = await findPending(params.token);
  if (!row) return NextResponse.json({ error: "This upload link has expired or was already used." }, { status: 410 });

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  const issuedOn = typeof form?.get("issued_on") === "string" ? String(form?.get("issued_on")) : null;
  const expiresOn = typeof form?.get("expires_on") === "string" ? String(form?.get("expires_on")) : null;
  const issuerName = typeof form?.get("issuer_name") === "string" ? String(form?.get("issuer_name")) : null;
  if (!(file instanceof File) || file.size === 0) return NextResponse.json({ error: "Choose a file to upload" }, { status: 422 });
  if (file.size > MAX_DOCUMENT_BYTES) return NextResponse.json({ error: `File is too large (max ${MAX_DOCUMENT_BYTES / 1024 / 1024}MB)` }, { status: 413 });

  try {
    const blobId = await insertDocumentBlob(db(), {
      orgId: row.org_id,
      fileName: file.name || row.cert_name,
      mimeType: file.type || "application/octet-stream",
      data: Buffer.from(await file.arrayBuffer()),
    });
    // If the landlord didn't fill dates, fall back to today + default
    // validity months — better than leaving the cert "missing" when the
    // file is right there in hand.
    const today = new Date();
    const fallbackIssued = today.toISOString().slice(0, 10);
    const fallbackExpires = new Date(today.getTime());
    fallbackExpires.setMonth(fallbackExpires.getMonth() + row.default_validity_months);

    const { data } = await writeWithAudit({
      table: "certificates",
      record: {
        id: row.id,
        document_url: `blob:${blobId}`,
        issued_on: issuedOn || fallbackIssued,
        expires_on: expiresOn || fallbackExpires.toISOString().slice(0, 10),
        issuer_name: issuerName || null,
        upload_token_hash: null,
        upload_token_expires_at: null,
      } as Record<string, unknown>,
      action: "UPDATE", org_id: row.org_id, ...UPLOAD_ACTOR,
    });
    // No cert-specific webhook event (yet); reuse document.received because
    // that's effectively what happened — a document arrived from the landlord.
    emit(row.org_id, "document.received", data as Record<string, unknown>);
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[landlord-upload/cert:POST]", err);
    return NextResponse.json({ error: toSafeErrorMessage(err) }, { status: 500 });
  }
}
