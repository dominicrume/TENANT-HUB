/**
 * Landlord certificate upload page (migration 074) — what the "Upload the
 * certificate" button in a certificate-request email opens. No account,
 * no login: the token in the URL is the whole credential, 72h window.
 */
"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useParams } from "next/navigation";
import * as s from "../../../_authStyles";

interface Info { certificateType: string; property: string; landlord: string | null; defaultValidityMonths: number; done: boolean }

export default function LandlordCertUploadPage() {
  const { token } = useParams<{ token: string }>();
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [issuedOn, setIssuedOn] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [issuerName, setIssuerName] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    fetch(`/api/landlord-upload/cert/${token}`).then(async (r) => {
      const b = await r.json().catch(() => null);
      if (!r.ok) { setError(b?.error ?? "This link isn&apos;t valid."); return; }
      setInfo(b); if (b?.done) setDone(true);
    }).catch(() => setError("Could not reach the server. Try again in a moment."));
  }, [token]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true); setError(null);
    const fd = new FormData();
    fd.append("file", file);
    if (issuedOn) fd.append("issued_on", issuedOn);
    if (expiresOn) fd.append("expires_on", expiresOn);
    if (issuerName) fd.append("issuer_name", issuerName);
    try {
      const r = await fetch(`/api/landlord-upload/cert/${token}`, { method: "POST", body: fd });
      const b = await r.json().catch(() => null);
      if (!r.ok) { setError(b?.error ?? "Upload failed. Try again."); setBusy(false); return; }
      setDone(true);
    } catch { setError("Could not reach the server. Try again."); setBusy(false); }
  }

  return (
    <main style={s.page}>
      <div style={s.card}>
        <h1 style={s.heading}>Upload a certificate</h1>
        {!info && !error && <p style={s.subBrands}>Checking your link…</p>}
        {error && !info && <div style={s.errorBox}>{error}</div>}
        {info && done && (
          <>
            <p style={s.subBrands}>Thank you{info.landlord ? `, ${info.landlord}` : ""}. The <strong>{info.certificateType}</strong> for <strong>{info.property}</strong> has been received and filed.</p>
            <p style={{ fontSize: 13, color: "#64748B" }}>You can close this page.</p>
          </>
        )}
        {info && !done && (
          <form onSubmit={onSubmit}>
            <p style={s.subBrands}>
              {info.landlord ? `Hello ${info.landlord}. ` : ""}Please upload the <strong>{info.certificateType}</strong> for <strong>{info.property}</strong>. PDF or photo, up to 15MB.
            </p>
            <label style={s.label} htmlFor="file">Certificate file</label>
            <input id="file" type="file" required accept="application/pdf,image/*" style={{ ...s.input, padding: 10 }} onChange={(e) => setFile(e.target.files?.[0] ?? null)} />

            <label style={{ ...s.label, marginTop: 14 }} htmlFor="issued_on">Issued on (optional)</label>
            <input id="issued_on" type="date" style={s.input} value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} />

            <label style={{ ...s.label, marginTop: 10 }} htmlFor="expires_on">Expires on (optional)</label>
            <input id="expires_on" type="date" style={s.input} value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} />
            <p style={{ fontSize: 12, color: "#64748B", marginTop: 4 }}>
              If left blank we&apos;ll assume today, valid for {info.defaultValidityMonths} months.
            </p>

            <label style={{ ...s.label, marginTop: 10 }} htmlFor="issuer_name">Who signed it off (optional)</label>
            <input id="issuer_name" type="text" placeholder="Gas engineer / electrician / contractor name" style={s.input} value={issuerName} onChange={(e) => setIssuerName(e.target.value)} />

            {error && <div style={s.errorBox}>{error}</div>}
            <button type="submit" style={s.submit} disabled={busy || !file}>{busy ? "Uploading…" : "Send the certificate"}</button>
            <p style={{ fontSize: 12, color: "#64748B", marginTop: 10 }}>This link works once and expires 72 hours after the request was sent.</p>
          </form>
        )}
      </div>
    </main>
  );
}
