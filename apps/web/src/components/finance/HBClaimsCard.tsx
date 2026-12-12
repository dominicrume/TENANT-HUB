/**
 * HBClaimsCard — last 6 months of Housing Benefit claims for one tenant,
 * side-by-side with the rent payments table on the "The money" tab.
 *
 * Why this exists (165): before migration 076, the system tracked HB STATUS
 * (active/in_progress/suspended) but not AMOUNT CLAIMED vs AMOUNT RECEIVED.
 * So the business couldn't answer "did BCC pay what we invoiced for this
 * tenant?" — the single question the service runs on. This card closes it
 * at the tenant-page level; the monthly council report rolls it up for all
 * tenants at once.
 *
 * Status, variance and chip colours are DERIVED, not stored — one place
 * (deriveHBClaimStatus in packages/validation) defines the business rule
 * so the tenant card, the bulk report and the CSV agree on everything.
 *
 * Money is stored in pence (bigint) and formatted at render time.
 * Navy / Amber / Cream only — no Tailwind `blue-*` / `red-*` (CLAUDE.md).
 */
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { deriveHBClaimStatus, type HBClaim } from "@tenant-hub/validation";
import { formatShortDate } from "../../lib/format";

const MONO = "'JetBrains Mono', ui-monospace, monospace";

function fmtPence(p: number | null | undefined): string {
  const n = (typeof p === "number" ? p : 0) / 100;
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

function monthLabel(iso: string): string {
  // Row stores the first-of-month; format as "Oct 2026".
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
}

function penceInputToPence(s: string): number | null {
  const clean = s.trim().replace(/[£,\s]/g, "");
  if (!clean) return null;
  if (!/^-?\d+(\.\d{1,2})?$/.test(clean)) return null;
  return Math.round(Number(clean) * 100);
}

interface Props {
  tenantId: string;
}

type Mode = { kind: "idle" } | { kind: "add" } | { kind: "receipt"; claim: HBClaim };

export function HBClaimsCard({ tenantId }: Props) {
  const [rows, setRows] = useState<HBClaim[] | null>(null);
  const [mode, setMode] = useState<Mode>({ kind: "idle" });
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/hb-claims?tenant_id=${tenantId}`);
      if (!res.ok) {
        setRows([]);
        return;
      }
      const data = (await res.json()) as HBClaim[];
      setRows(Array.isArray(data) ? data : []);
    } catch {
      setRows([]);
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  const lastSix = useMemo(() => (rows ?? []).slice(0, 6), [rows]);

  const totals = useMemo(() => {
    let claimed = 0;
    let received = 0;
    for (const r of lastSix) {
      claimed += Number(r.claim_amount_pence) || 0;
      received += Number(r.received_amount_pence) || 0;
    }
    return { claimed, received, variance: received - claimed };
  }, [lastSix]);

  return (
    <section
      style={{
        background: "var(--surface, #FFFFFF)",
        border: "1px solid #EDE8E1",
        borderRadius: 12,
        padding: 20,
        marginTop: 20,
        fontFamily: "'Sora', sans-serif",
      }}
    >
      <header style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
        <h3
          style={{
            margin: 0,
            fontSize: 15,
            fontWeight: 700,
            color: "var(--navy, #0F1C2E)",
          }}
        >
          Housing Benefit claims
        </h3>
        <span style={{ fontSize: 12, color: "#7A8499" }}>
          claimed vs received — last 6 months
        </span>
        <div style={{ marginLeft: "auto" }}>
          <button
            type="button"
            onClick={() => {
              setErr(null);
              setMode({ kind: "add" });
            }}
            style={{
              background: "var(--navy, #0F1C2E)",
              color: "#fff",
              border: "none",
              borderRadius: 8,
              padding: "8px 14px",
              fontWeight: 600,
              fontSize: 13,
              cursor: "pointer",
              fontFamily: "'Sora', sans-serif",
            }}
          >
            Add claim
          </button>
        </div>
      </header>

      {rows === null ? (
        <p style={{ color: "#7A8499", fontSize: 13 }}>Loading…</p>
      ) : lastSix.length === 0 ? (
        <p style={{ color: "#7A8499", fontSize: 13 }}>
          No claims logged yet. Add one when BCC accepts a tenant&apos;s HB claim.
        </p>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table
            style={{
              width: "100%",
              borderCollapse: "collapse",
              fontSize: 13,
            }}
          >
            <thead>
              <tr style={{ textAlign: "left", color: "#7A8499", fontSize: 11, textTransform: "uppercase", letterSpacing: ".04em" }}>
                <th style={{ padding: "6px 8px" }}>Month</th>
                <th style={{ padding: "6px 8px", textAlign: "right" }}>Claimed</th>
                <th style={{ padding: "6px 8px", textAlign: "right" }}>Received</th>
                <th style={{ padding: "6px 8px", textAlign: "right" }}>Variance</th>
                <th style={{ padding: "6px 8px" }}>Status</th>
                <th style={{ padding: "6px 8px" }}>BCC ref</th>
                <th style={{ padding: "6px 8px" }} />
              </tr>
            </thead>
            <tbody>
              {lastSix.map((c) => {
                const d = deriveHBClaimStatus(c);
                const varColor =
                  d.status === "awaiting"
                    ? "#7A8499"
                    : d.status === "short"
                    ? "#B36B1F" // amber, deeper for contrast on text
                    : d.status === "over"
                    ? "var(--navy, #0F1C2E)"
                    : "#1E7F4F"; // green for exact-match
                return (
                  <tr key={c.id} style={{ borderTop: "1px solid #F3EEE7", verticalAlign: "middle" }}>
                    <td style={{ padding: "8px", fontFamily: MONO }}>{monthLabel(c.claim_month)}</td>
                    <td style={{ padding: "8px", textAlign: "right", fontFamily: MONO }}>
                      {fmtPence(c.claim_amount_pence)}
                    </td>
                    <td style={{ padding: "8px", textAlign: "right", fontFamily: MONO }}>
                      {c.received_amount_pence === null || c.received_amount_pence === undefined
                        ? "—"
                        : fmtPence(c.received_amount_pence)}
                    </td>
                    <td
                      style={{
                        padding: "8px",
                        textAlign: "right",
                        fontFamily: MONO,
                        color: varColor,
                      }}
                    >
                      {d.status === "awaiting" ? "—" : fmtPence(d.variance_pence)}
                    </td>
                    <td style={{ padding: "8px" }}>
                      <StatusChip status={d.status} varPence={d.variance_pence} />
                    </td>
                    <td style={{ padding: "8px", fontFamily: MONO, color: "#7A8499" }}>
                      {c.bcc_reference || "—"}
                    </td>
                    <td style={{ padding: "8px", textAlign: "right" }}>
                      {d.status === "awaiting" ? (
                        <button
                          type="button"
                          onClick={() => {
                            setErr(null);
                            setMode({ kind: "receipt", claim: c });
                          }}
                          style={{
                            background: "var(--amber, #E8A84C)",
                            color: "var(--navy, #0F1C2E)",
                            border: "none",
                            borderRadius: 6,
                            padding: "6px 10px",
                            fontWeight: 600,
                            fontSize: 12,
                            cursor: "pointer",
                            fontFamily: "'Sora', sans-serif",
                          }}
                        >
                          Record a receipt
                        </button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr style={{ borderTop: "2px solid var(--navy, #0F1C2E)", color: "var(--navy, #0F1C2E)" }}>
                <td style={{ padding: "8px", fontWeight: 700 }}>Totals</td>
                <td style={{ padding: "8px", textAlign: "right", fontFamily: MONO, fontWeight: 700 }}>
                  {fmtPence(totals.claimed)}
                </td>
                <td style={{ padding: "8px", textAlign: "right", fontFamily: MONO, fontWeight: 700 }}>
                  {fmtPence(totals.received)}
                </td>
                <td
                  style={{
                    padding: "8px",
                    textAlign: "right",
                    fontFamily: MONO,
                    fontWeight: 700,
                    color:
                      totals.variance === 0
                        ? "#1E7F4F"
                        : totals.variance < 0
                        ? "#B36B1F"
                        : "var(--navy, #0F1C2E)",
                  }}
                >
                  {fmtPence(totals.variance)}
                </td>
                <td colSpan={3} />
              </tr>
            </tfoot>
          </table>
        </div>
      )}

      {err && (
        <p style={{ color: "#B24A31", fontSize: 13, marginTop: 10 }}>
          {err}
        </p>
      )}

      {mode.kind === "add" && (
        <AddClaimForm
          busy={busy}
          onCancel={() => setMode({ kind: "idle" })}
          onSubmit={async ({ claim_month, claim_amount_pence, bcc_reference, notes }) => {
            setBusy(true);
            setErr(null);
            try {
              const res = await fetch("/api/hb-claims", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  tenant_id: tenantId,
                  claim_month,
                  claim_amount_pence,
                  bcc_reference: bcc_reference || null,
                  notes: notes || null,
                }),
              });
              if (!res.ok) {
                const b = await res.json().catch(() => null);
                throw new Error(b?.error ?? `${res.status} ${res.statusText}`);
              }
              setMode({ kind: "idle" });
              await load();
            } catch (e) {
              setErr(e instanceof Error ? e.message : "Could not add claim");
            } finally {
              setBusy(false);
            }
          }}
        />
      )}

      {mode.kind === "receipt" && (
        <RecordReceiptForm
          claim={mode.claim}
          busy={busy}
          onCancel={() => setMode({ kind: "idle" })}
          onSubmit={async ({ received_amount_pence, received_at }) => {
            setBusy(true);
            setErr(null);
            try {
              const res = await fetch(`/api/hb-claims/${mode.claim.id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ received_amount_pence, received_at }),
              });
              if (!res.ok) {
                const b = await res.json().catch(() => null);
                throw new Error(b?.error ?? `${res.status} ${res.statusText}`);
              }
              setMode({ kind: "idle" });
              await load();
            } catch (e) {
              setErr(e instanceof Error ? e.message : "Could not record receipt");
            } finally {
              setBusy(false);
            }
          }}
        />
      )}
    </section>
  );
}

function StatusChip({ status, varPence }: { status: ReturnType<typeof deriveHBClaimStatus>["status"]; varPence: number }) {
  const label =
    status === "awaiting"
      ? "Awaiting receipt"
      : status === "received"
      ? "Received"
      : status === "short"
      ? `Short-paid ${fmtPence(Math.abs(varPence))}`
      : `Over-paid ${fmtPence(varPence)}`;
  const bg =
    status === "received"
      ? "rgba(30,127,79,0.12)"
      : status === "short"
      ? "rgba(232,168,76,0.18)"
      : status === "over"
      ? "rgba(15,28,46,0.08)"
      : "rgba(122,132,153,0.14)";
  const fg =
    status === "received"
      ? "#1E7F4F"
      : status === "short"
      ? "#B36B1F"
      : status === "over"
      ? "var(--navy, #0F1C2E)"
      : "#7A8499";
  return (
    <span
      style={{
        display: "inline-block",
        background: bg,
        color: fg,
        padding: "3px 8px",
        borderRadius: 12,
        fontSize: 11,
        fontWeight: 600,
      }}
    >
      {label}
    </span>
  );
}

function AddClaimForm({
  busy,
  onCancel,
  onSubmit,
}: {
  busy: boolean;
  onCancel: () => void;
  onSubmit: (v: { claim_month: string; claim_amount_pence: number; bcc_reference: string; notes: string }) => void;
}) {
  const now = new Date();
  const defaultMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const [month, setMonth] = useState(defaultMonth);
  const [amount, setAmount] = useState("");
  const [bccRef, setBccRef] = useState("");
  const [notes, setNotes] = useState("");
  const [localErr, setLocalErr] = useState<string | null>(null);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const pence = penceInputToPence(amount);
    if (pence === null) {
      setLocalErr("Enter the claimed amount (e.g. 480.00)");
      return;
    }
    setLocalErr(null);
    onSubmit({
      claim_month: `${month}-01`,
      claim_amount_pence: pence,
      bcc_reference: bccRef,
      notes,
    });
  }

  return (
    <form
      onSubmit={submit}
      style={{
        marginTop: 14,
        padding: 14,
        background: "var(--cream, #F8F4EF)",
        borderRadius: 8,
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
        gap: 10,
      }}
    >
      <Field label="Claim month">
        <input
          type="month"
          value={month}
          onChange={(e) => setMonth(e.target.value)}
          required
          style={inputStyle}
        />
      </Field>
      <Field label="Claimed (£)">
        <input
          type="text"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder="480.00"
          required
          style={{ ...inputStyle, fontFamily: MONO }}
        />
      </Field>
      <Field label="BCC reference (optional)">
        <input
          type="text"
          value={bccRef}
          onChange={(e) => setBccRef(e.target.value)}
          style={{ ...inputStyle, fontFamily: MONO }}
        />
      </Field>
      <Field label="Notes (optional)">
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          style={inputStyle}
        />
      </Field>
      <div style={{ gridColumn: "1 / -1", display: "flex", gap: 10, alignItems: "center" }}>
        <button type="submit" disabled={busy} style={primaryBtn}>
          {busy ? "Saving…" : "Save claim"}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} style={ghostBtn}>
          Cancel
        </button>
        {localErr && <span style={{ color: "#B24A31", fontSize: 12 }}>{localErr}</span>}
      </div>
    </form>
  );
}

function RecordReceiptForm({
  claim,
  busy,
  onCancel,
  onSubmit,
}: {
  claim: HBClaim;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (v: { received_amount_pence: number; received_at: string }) => void;
}) {
  const [amount, setAmount] = useState(
    (Number(claim.claim_amount_pence) / 100).toFixed(2),
  );
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [localErr, setLocalErr] = useState<string | null>(null);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const pence = penceInputToPence(amount);
    if (pence === null) {
      setLocalErr("Enter the received amount (e.g. 480.00)");
      return;
    }
    setLocalErr(null);
    onSubmit({ received_amount_pence: pence, received_at: date });
  }

  return (
    <form
      onSubmit={submit}
      style={{
        marginTop: 14,
        padding: 14,
        background: "var(--cream, #F8F4EF)",
        borderRadius: 8,
        display: "grid",
        gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
        gap: 10,
      }}
    >
      <div style={{ gridColumn: "1 / -1", fontSize: 12, color: "#7A8499" }}>
        Claim for {monthLabel(claim.claim_month)} — claimed{" "}
        <strong style={{ fontFamily: MONO }}>{fmtPence(claim.claim_amount_pence)}</strong>
      </div>
      <Field label="Received (£)">
        <input
          type="text"
          inputMode="decimal"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          required
          style={{ ...inputStyle, fontFamily: MONO }}
        />
      </Field>
      <Field label="Received on">
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          required
          style={inputStyle}
        />
      </Field>
      <div style={{ gridColumn: "1 / -1", display: "flex", gap: 10, alignItems: "center" }}>
        <button type="submit" disabled={busy} style={primaryBtn}>
          {busy ? "Saving…" : "Save receipt"}
        </button>
        <button type="button" onClick={onCancel} disabled={busy} style={ghostBtn}>
          Cancel
        </button>
        {localErr && <span style={{ color: "#B24A31", fontSize: 12 }}>{localErr}</span>}
      </div>
    </form>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 4, minWidth: 0 }}>
      <span
        style={{
          fontSize: 11,
          color: "#7A8499",
          textTransform: "uppercase",
          letterSpacing: ".04em",
          fontWeight: 600,
        }}
      >
        {label}
      </span>
      {children}
    </label>
  );
}

const inputStyle: React.CSSProperties = {
  padding: "8px 10px",
  borderRadius: 6,
  border: "1px solid #D4CCBF",
  background: "#fff",
  fontSize: 13,
  fontFamily: "'Sora', sans-serif",
  color: "var(--navy, #0F1C2E)",
};

const primaryBtn: React.CSSProperties = {
  background: "var(--navy, #0F1C2E)",
  color: "#fff",
  border: "none",
  borderRadius: 8,
  padding: "8px 14px",
  fontWeight: 600,
  fontSize: 13,
  cursor: "pointer",
  fontFamily: "'Sora', sans-serif",
};

const ghostBtn: React.CSSProperties = {
  background: "transparent",
  color: "var(--navy, #0F1C2E)",
  border: "1px solid #D4CCBF",
  borderRadius: 8,
  padding: "8px 14px",
  fontWeight: 600,
  fontSize: 13,
  cursor: "pointer",
  fontFamily: "'Sora', sans-serif",
};

export default HBClaimsCard;
