/**
 * Paperwork — the certificate lifecycle view (migration 074, 2026-12-11).
 *
 * The old matrix (C32) answered "which cells are red?" but nothing else:
 * 9 properties x 9 cert types meant 81 identical red cells with only
 * "upload" and no way to triage. This rewrite flattens the matrix into a
 * sortable list, scoped by three filter chips (missing / expiring 30 /
 * expiring 90), and gives each row an action that fits its state:
 *   - Missing + landlord:        "Request from landlord" (email, 72h link)
 *   - Missing + managing_agent:  "Upload"
 *   - Expiring:                  "Chase renewal"
 *   - Valid:                     "View / Replace"
 *
 * Still H8: a background refresh never blanks the list.
 */
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { PaperworkRow, PaperworkCell } from "../../api/paperwork/route";
import { formatShortDate } from "../../../lib/format";
import { useAuth } from "../../../contexts/AuthContext";

type Status = PaperworkCell["status"];

interface FlatCert {
  propertyId: string;
  propertyName: string;
  landlordName: string | null;
  cell: PaperworkCell;
}

const STATUS_STYLE: Record<Status, { bg: string; color: string; label: string }> = {
  valid:    { bg: "rgba(46,158,107,.14)",  color: "var(--live)",       label: "Valid" },
  expiring: { bg: "rgba(232,168,76,.18)",  color: "var(--amber-deep)", label: "Expiring" },
  expired:  { bg: "rgba(178,74,49,.14)",   color: "var(--brick)",      label: "Expired" },
  missing:  { bg: "rgba(178,74,49,.10)",   color: "var(--brick)",      label: "Missing" },
};

type Filter = "all" | "missing" | "expiring30" | "expiring90";

function daysUntil(dateStr: string | null): number | null {
  if (!dateStr) return null;
  const midnight = new Date(); midnight.setHours(0, 0, 0, 0);
  return Math.floor((new Date(dateStr).getTime() - midnight.getTime()) / 864e5);
}

/** Sort key: the sooner you need to act, the smaller the key. */
function sortKey(f: FlatCert): number {
  const s = f.cell.status;
  if (s === "expired") return -1000;
  if (s === "missing") return -500;
  const days = daysUntil(f.cell.expiresOn);
  if (days !== null) return days;
  return 9999;
}

export default function PaperworkPage() {
  const { profile } = useAuth();
  const [rows, setRows] = useState<PaperworkRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<{ propertyId: string; name: string; certificateTypeId: string; certificateId: string | null } | null>(null);
  const [issuedOn, setIssuedOn] = useState("");
  const [expiresOn, setExpiresOn] = useState("");
  const [issuerName, setIssuerName] = useState("");
  const [issuerContact, setIssuerContact] = useState("");
  const [responsibility, setResponsibility] = useState<"landlord" | "managing_agent">("landlord");
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [requestingId, setRequestingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/paperwork");
    if (!res.ok) { const b = await res.json().catch(() => null); setError(b?.error ?? `${res.status} ${res.statusText}`); return; }
    const body = (await res.json()) as { rows: PaperworkRow[] };
    setRows(body.rows);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const flat: FlatCert[] = useMemo(() => {
    const out: FlatCert[] = [];
    for (const row of rows ?? []) {
      for (const cell of row.cells) {
        out.push({ propertyId: row.propertyId, propertyName: row.propertyName, landlordName: row.landlordName, cell });
      }
    }
    out.sort((a, b) => sortKey(a) - sortKey(b));
    return out;
  }, [rows]);

  const counts = useMemo(() => {
    let missing = 0, exp30 = 0, exp90 = 0, valid = 0;
    for (const f of flat) {
      if (f.cell.status === "missing" || f.cell.status === "expired") missing += 1;
      else if (f.cell.status === "expiring") {
        const d = daysUntil(f.cell.expiresOn) ?? 999;
        if (d <= 30) exp30 += 1;
        if (d <= 90) exp90 += 1;
      } else if (f.cell.status === "valid") valid += 1;
    }
    return { missing, exp30, exp90, valid, total: flat.length };
  }, [flat]);

  const visible = useMemo(() => {
    return flat.filter((f) => {
      if (filter === "missing") return f.cell.status === "missing" || f.cell.status === "expired";
      if (filter === "expiring30") return f.cell.status === "expiring" && (daysUntil(f.cell.expiresOn) ?? 999) <= 30;
      if (filter === "expiring90") return f.cell.status === "expiring" && (daysUntil(f.cell.expiresOn) ?? 999) <= 90;
      return true;
    });
  }, [flat, filter]);

  async function saveCertificate(e: React.FormEvent) {
    e.preventDefault();
    if (!open) return;
    setBusy(true); setFormError(null);
    const isUpdate = !!open.certificateId;
    const url = isUpdate ? `/api/certificates/${open.certificateId}` : "/api/certificates";
    const method = isUpdate ? "PATCH" : "POST";
    const res = await fetch(url, {
      method, headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        property_id: open.propertyId,
        certificate_type_id: open.certificateTypeId,
        issued_on: issuedOn || null,
        expires_on: expiresOn || null,
        issuer_name: issuerName || null,
        issuer_contact: issuerContact || null,
        responsibility,
      }),
    });
    setBusy(false);
    if (!res.ok) { const b = await res.json().catch(() => null); setFormError(b?.error ?? "Could not save the certificate"); return; }
    setOpen(null); setIssuedOn(""); setExpiresOn(""); setIssuerName(""); setIssuerContact(""); setResponsibility("landlord");
    void load();
  }

  async function requestFromLandlord(cell: PaperworkCell, propertyId: string, mode: "request" | "chase") {
    if (!cell.certificateTypeId) return;
    setRequestingId(cell.certificateId ?? `new:${propertyId}:${cell.certificateTypeId}`);
    setNotice(null); setError(null);

    try {
      // If the cert row does not exist yet, create a placeholder first so
      // the request route has something to update. The placeholder carries
      // responsibility=landlord (that is the whole point of this click).
      let certId = cell.certificateId;
      if (!certId) {
        const createRes = await fetch("/api/certificates", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            property_id: propertyId,
            certificate_type_id: cell.certificateTypeId,
            responsibility: "landlord",
          }),
        });
        if (!createRes.ok) {
          const b = await createRes.json().catch(() => null);
          setError(b?.error ?? "Could not start the request.");
          setRequestingId(null); return;
        }
        const created = await createRes.json();
        certId = created.id;
      }
      const reqRes = await fetch(`/api/certificates/${certId}/request`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode }),
      });
      const body = await reqRes.json().catch(() => null);
      if (!reqRes.ok) { setError(body?.error ?? "Could not send the request."); setRequestingId(null); return; }
      setNotice(`Emailed ${body.to}. Link expires in 72 hours.`);
      void load();
    } finally {
      setRequestingId(null);
    }
  }

  function openEditor(f: FlatCert) {
    if (!f.cell.certificateTypeId) return;
    setOpen({
      propertyId: f.propertyId, name: f.cell.name,
      certificateTypeId: f.cell.certificateTypeId, certificateId: f.cell.certificateId,
    });
    setIssuedOn(f.cell.issuedOn ?? "");
    setExpiresOn(f.cell.expiresOn ?? "");
    setIssuerName(f.cell.issuerName ?? "");
    setIssuerContact(f.cell.issuerContact ?? "");
    setResponsibility(f.cell.responsibility ?? "landlord");
    setFormError(null);
  }

  if (error && !rows) return <div style={{ padding: "1.75rem" }}><p style={{ color: "var(--brick)" }}>{error}</p></div>;

  return (
    <div style={{ padding: "1.75rem", maxWidth: 1180 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 16, flexWrap: "wrap" }}>
        <div>
          <h1 style={{ marginBottom: 6 }}>Paperwork</h1>
          <p className="muted" style={{ marginTop: 0, marginBottom: 20, maxWidth: 720 }}>
            Every certificate the portfolio needs, sorted by what&apos;s about to lapse. Click a row to add dates, record the issuer, or chase the landlord.
          </p>
        </div>
        {profile?.role === "admin" && (
          <Link
            href="/paperwork/trash"
            className="btn ghost sm"
            style={{ whiteSpace: "nowrap", textDecoration: "none" }}
            title="Admin-only · restore deleted files from the last 90 days"
          >
            🗂️ Trash
          </Link>
        )}
      </div>

      {notice && (
        <div role="status" style={{ background: "rgba(46,158,107,.12)", color: "var(--live)", padding: "10px 14px", borderRadius: 10, marginBottom: 14, fontWeight: 600 }}>
          {notice}
        </div>
      )}
      {error && rows && (
        <div role="alert" style={{ background: "rgba(178,74,49,.12)", color: "var(--brick)", padding: "10px 14px", borderRadius: 10, marginBottom: 14, fontWeight: 600 }}>
          {error}
        </div>
      )}

      <section style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12, marginBottom: 20 }}>
        <Tile active={filter === "missing"}    onClick={() => setFilter(filter === "missing" ? "all" : "missing")}
              n={counts.missing} label="Missing or expired" tone="brick" />
        <Tile active={filter === "expiring30"} onClick={() => setFilter(filter === "expiring30" ? "all" : "expiring30")}
              n={counts.exp30}   label="Expiring in 30 days" tone="amber" />
        <Tile active={filter === "expiring90"} onClick={() => setFilter(filter === "expiring90" ? "all" : "expiring90")}
              n={counts.exp90}   label="Expiring in 90 days" tone="amber-soft" />
        <Tile active={false} onClick={() => setFilter("all")}
              n={counts.valid}   label="Valid & current" tone="live" />
      </section>

      <section className="card" style={{ overflowX: "auto" }}>
        {rows === null ? (
          <div className="li"><p className="muted">Loading…</p></div>
        ) : visible.length === 0 ? (
          <div className="li"><div className="body"><b>Nothing to show</b><p>{filter === "all" ? "No properties yet — add one on the Properties page first." : "Nothing matches that filter."}</p></div></div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
            <thead>
              <tr style={{ background: "var(--cream)", textAlign: "left" }}>
                <th style={th}>Certificate</th>
                <th style={th}>Property</th>
                <th style={th}>Status</th>
                <th style={th}>Issued</th>
                <th style={th}>Expires</th>
                <th style={th}>Issuer</th>
                <th style={th}>Who owns it</th>
                <th style={{ ...th, textAlign: "right" }}>Action</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((f) => {
                const tone = STATUS_STYLE[f.cell.status];
                const days = daysUntil(f.cell.expiresOn);
                const rowKey = `${f.propertyId}:${f.cell.name}`;
                const idForBusy = f.cell.certificateId ?? `new:${f.propertyId}:${f.cell.certificateTypeId}`;
                const isBusy = requestingId === idForBusy;
                return (
                  <tr key={rowKey} style={{ borderTop: "1px solid var(--line)" }}>
                    <td style={td}><span style={{ fontWeight: 600, color: "var(--navy)" }}>{f.cell.name}</span></td>
                    <td style={td}>
                      <div style={{ fontWeight: 600, color: "var(--navy)" }}>{f.propertyName}</div>
                      {f.landlordName && <div className="muted" style={{ fontSize: 12 }}>{f.landlordName}</div>}
                    </td>
                    <td style={td}>
                      <span style={{ display: "inline-block", padding: "4px 10px", borderRadius: 999, background: tone.bg, color: tone.color, fontWeight: 600, fontSize: 12 }}>
                        {tone.label}
                        {f.cell.status === "expiring" && days !== null ? ` · ${days}d` : ""}
                      </span>
                    </td>
                    <td style={{ ...td, fontFamily: "var(--mono, ui-monospace)", fontSize: 12.5 }}>{f.cell.issuedOn ? formatShortDate(f.cell.issuedOn) : "—"}</td>
                    <td style={{ ...td, fontFamily: "var(--mono, ui-monospace)", fontSize: 12.5 }}>{f.cell.expiresOn ? formatShortDate(f.cell.expiresOn) : "—"}</td>
                    <td style={td}>
                      {f.cell.issuerName ? (
                        <div>
                          <div style={{ fontWeight: 600 }}>{f.cell.issuerName}</div>
                          {f.cell.issuerContact && <div className="muted" style={{ fontSize: 12 }}>{f.cell.issuerContact}</div>}
                        </div>
                      ) : <span className="muted">—</span>}
                    </td>
                    <td style={td}>
                      <span style={{
                        display: "inline-block", padding: "3px 9px", borderRadius: 6,
                        background: f.cell.responsibility === "landlord" ? "rgba(15,28,46,.08)" : "rgba(232,168,76,.16)",
                        color: f.cell.responsibility === "landlord" ? "var(--navy)" : "var(--amber-deep)",
                        fontSize: 11.5, fontWeight: 600, textTransform: "uppercase", letterSpacing: ".04em",
                      }}>
                        {f.cell.responsibility === "landlord" ? "Landlord" : "In-house"}
                      </span>
                      {f.cell.lastChasedAt && (
                        <div className="muted" style={{ fontSize: 11, marginTop: 4 }}>Chased {formatShortDate(f.cell.lastChasedAt)}</div>
                      )}
                    </td>
                    <td style={{ ...td, textAlign: "right" }}>
                      {renderAction(f, isBusy, {
                        onRequest: (mode) => requestFromLandlord(f.cell, f.propertyId, mode),
                        onOpen: () => openEditor(f),
                      })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {open && (
        <div style={{ position: "fixed", inset: 0, background: "rgba(15,28,46,.45)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 50 }} onClick={() => setOpen(null)}>
          <form onSubmit={saveCertificate} onClick={(e) => e.stopPropagation()} className="card" style={{ padding: 22, width: 440, display: "grid", gap: 12 }}>
            <h3 style={{ margin: 0 }}>{open.certificateId ? "Update" : "Add"} {open.name}</h3>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
              <label><span className="lbl">Issued</span>
                <input type="date" value={issuedOn} onChange={(e) => setIssuedOn(e.target.value)} style={inp} /></label>
              <label><span className="lbl">Expires</span>
                <input type="date" value={expiresOn} onChange={(e) => setExpiresOn(e.target.value)} style={inp} /></label>
            </div>
            <label><span className="lbl">Issued by (engineer / contractor)</span>
              <input type="text" value={issuerName} onChange={(e) => setIssuerName(e.target.value)} style={inp} placeholder="e.g. John Smith, Gas Safe #123456" /></label>
            <label><span className="lbl">Issuer contact (phone or email)</span>
              <input type="text" value={issuerContact} onChange={(e) => setIssuerContact(e.target.value)} style={inp} placeholder="Optional" /></label>
            <label><span className="lbl">Who owns renewing this</span>
              <select value={responsibility} onChange={(e) => setResponsibility(e.target.value as "landlord" | "managing_agent")} style={inp}>
                <option value="landlord">Landlord (chase them)</option>
                <option value="managing_agent">In-house / managing agent (we handle it)</option>
              </select></label>
            {formError && <p style={{ color: "var(--brick)", margin: 0, fontSize: 13 }}>{formError}</p>}
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button type="button" className="btn ghost sm" onClick={() => setOpen(null)}>Cancel</button>
              <button type="submit" className="rel sm" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function renderAction(
  f: FlatCert,
  busy: boolean,
  on: { onRequest: (mode: "request" | "chase") => void; onOpen: () => void },
) {
  const resp = f.cell.responsibility;
  if (f.cell.status === "missing" || f.cell.status === "expired") {
    if (resp === "landlord") {
      return (
        <button type="button" className="rel sm" disabled={busy} onClick={() => on.onRequest("request")}>
          {busy ? "Sending…" : "Request from landlord"}
        </button>
      );
    }
    return <button type="button" className="rel sm" onClick={on.onOpen}>Upload</button>;
  }
  if (f.cell.status === "expiring") {
    if (resp === "landlord") {
      return (
        <button type="button" className="rel sm" disabled={busy} onClick={() => on.onRequest("chase")}>
          {busy ? "Sending…" : "Chase renewal"}
        </button>
      );
    }
    return <button type="button" className="rel sm" onClick={on.onOpen}>Renew</button>;
  }
  return <button type="button" className="btn ghost sm" onClick={on.onOpen}>View / Replace</button>;
}

type TileTone = "brick" | "amber" | "amber-soft" | "live";
const TILE_PALETTE: Record<TileTone, { fg: string; bg: string; border: string }> = {
  brick:       { fg: "var(--brick)",      bg: "rgba(178,74,49,.10)",  border: "rgba(178,74,49,.35)" },
  amber:       { fg: "var(--amber-deep)", bg: "rgba(232,168,76,.16)", border: "rgba(232,168,76,.45)" },
  "amber-soft":{ fg: "var(--amber-deep)", bg: "rgba(232,168,76,.08)", border: "rgba(232,168,76,.25)" },
  live:        { fg: "var(--live)",       bg: "rgba(46,158,107,.12)", border: "rgba(46,158,107,.3)"  },
};

function Tile({ active, onClick, n, label, tone }: {
  active: boolean; onClick: () => void; n: number; label: string;
  tone: TileTone;
}) {
  const p = TILE_PALETTE[tone];
  return (
    <button
      type="button" onClick={onClick}
      style={{
        textAlign: "left", padding: "16px 18px", borderRadius: 12,
        background: p.bg, color: p.fg,
        border: `1px solid ${active ? p.fg : p.border}`,
        boxShadow: active ? `0 0 0 3px ${p.bg}` : "none",
        cursor: "pointer", fontFamily: "inherit",
      }}
      aria-pressed={active}
    >
      <div style={{ fontSize: 28, fontWeight: 800, lineHeight: 1 }}>{n}</div>
      <div style={{ fontSize: 13, fontWeight: 600, marginTop: 6, opacity: 0.9 }}>{label}</div>
    </button>
  );
}

const th: React.CSSProperties = { padding: "12px 14px", fontWeight: 600, color: "var(--slate)", whiteSpace: "nowrap" };
const td: React.CSSProperties = { padding: "12px 14px", verticalAlign: "top" };
const inp: React.CSSProperties = { width: "100%", minHeight: 44, padding: "10px 12px", borderRadius: 10, border: "1px solid var(--line)", fontSize: 14, fontFamily: "inherit", background: "var(--surface)", boxSizing: "border-box" };
