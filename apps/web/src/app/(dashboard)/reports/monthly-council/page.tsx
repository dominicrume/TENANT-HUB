/**
 * /reports/monthly-council — the monthly BCC-ready roll-up.
 *
 * Replaces the old per-tenant picker (still at /reports for backward
 * compatibility) with a month + landlord picker + bulk run. One click
 * gives every tenant, HB claimed vs received, support hours, voids and
 * totals — the whole month-end attachment, not one page at a time.
 *
 * Navy / Amber / Cream tokens only. Money + reference fields in JetBrains
 * Mono. No Tailwind blue-* / red-* (CLAUDE.md).
 */
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";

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
  support_hours: number;
  voids_days: number;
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

interface Landlord {
  id: string;
  name: string;
}

const MONO = "'JetBrains Mono', ui-monospace, monospace";

function fmtPence(p: number | null | undefined): string {
  const n = (typeof p === "number" ? p : 0) / 100;
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(n);
}

function defaultMonth(): string {
  // Last full month — the one BCC is actually invoicing for.
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export default function MonthlyCouncilBulkReportPage() {
  const [month, setMonth] = useState<string>(defaultMonth());
  const [landlordId, setLandlordId] = useState<string>("");
  const [landlords, setLandlords] = useState<Landlord[]>([]);
  const [report, setReport] = useState<ReportPayload | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/landlords")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setLandlords(Array.isArray(d) ? d : []))
      .catch(() => setLandlords([]));
  }, []);

  const run = useCallback(async () => {
    setBusy(true);
    setErr(null);
    try {
      const qs = new URLSearchParams();
      qs.set("month", `${month}-01`);
      if (landlordId) qs.set("landlord_id", landlordId);
      const res = await fetch(`/api/reports/monthly-council?${qs.toString()}`);
      if (!res.ok) {
        const b = await res.json().catch(() => null);
        throw new Error(b?.error ?? `${res.status} ${res.statusText}`);
      }
      setReport((await res.json()) as ReportPayload);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not run the report");
      setReport(null);
    } finally {
      setBusy(false);
    }
  }, [month, landlordId]);

  const csvHref = useMemo(() => {
    if (!report) return "";
    const qs = new URLSearchParams();
    qs.set("month", `${month}-01`);
    if (landlordId) qs.set("landlord_id", landlordId);
    qs.set("format", "csv");
    return `/api/reports/monthly-council?${qs.toString()}`;
  }, [report, month, landlordId]);

  return (
    <div style={{ padding: "1.75rem", fontFamily: "'Sora', sans-serif", color: "var(--navy, #0F1C2E)" }}>
      <header style={{ marginBottom: 18 }}>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: "var(--navy, #0F1C2E)" }}>
          Monthly council report
        </h1>
        <p style={{ margin: "6px 0 0", fontSize: 13, color: "#7A8499" }}>
          One run covers every tenant — HB claimed vs received, support hours, voids and totals.
        </p>
      </header>

      <div
        style={{
          display: "flex",
          gap: 10,
          flexWrap: "wrap",
          alignItems: "end",
          marginBottom: 16,
          padding: 14,
          background: "var(--cream, #F8F4EF)",
          borderRadius: 10,
        }}
      >
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={filterLabel}>Month</span>
          <input
            type="month"
            value={month}
            onChange={(e) => setMonth(e.target.value)}
            style={inputStyle}
          />
        </label>
        <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <span style={filterLabel}>Landlord</span>
          <select
            value={landlordId}
            onChange={(e) => setLandlordId(e.target.value)}
            style={inputStyle}
          >
            <option value="">All landlords</option>
            {landlords.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <button type="button" onClick={run} disabled={busy} style={primaryBtn}>
          {busy ? "Running…" : "Run report"}
        </button>
        {report && (
          <a href={csvHref} download style={ghostBtn}>
            Export CSV
          </a>
        )}
      </div>

      {err && (
        <p style={{ color: "#B24A31", fontSize: 13, marginBottom: 12 }}>
          {err}
        </p>
      )}

      {report && (
        <>
          <section
            style={{
              background: "var(--surface, #FFFFFF)",
              border: "1px solid #EDE8E1",
              borderRadius: 12,
              padding: 14,
              marginBottom: 16,
            }}
          >
            <h2 style={{ margin: "0 0 8px", fontSize: 14, color: "var(--navy, #0F1C2E)" }}>
              Voids by property · {report.month_label}
            </h2>
            {report.property_voids.length === 0 ? (
              <p style={{ color: "#7A8499", fontSize: 13, margin: 0 }}>
                No properties in scope for this month.
              </p>
            ) : (
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))",
                  gap: 10,
                }}
              >
                {report.property_voids.map((p) => (
                  <div
                    key={p.property_id}
                    style={{
                      padding: 10,
                      border: "1px solid #F3EEE7",
                      borderRadius: 8,
                      background: "var(--cream, #F8F4EF)",
                    }}
                  >
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{p.property_name}</div>
                    <div style={{ fontSize: 12, color: "#7A8499", marginTop: 4 }}>
                      {p.void_days} void · {p.occupied_days} let ·{" "}
                      <span style={{ fontFamily: MONO }}>
                        {p.total_days === 0
                          ? "0%"
                          : `${Math.round((p.void_days / p.total_days) * 100)}%`}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section
            style={{
              background: "var(--surface, #FFFFFF)",
              border: "1px solid #EDE8E1",
              borderRadius: 12,
              padding: 14,
              overflowX: "auto",
            }}
          >
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ textAlign: "left", color: "#7A8499", fontSize: 11, textTransform: "uppercase", letterSpacing: ".04em" }}>
                  <th style={th}>Tenant</th>
                  <th style={th}>DOB</th>
                  <th style={th}>NINO</th>
                  <th style={th}>Property</th>
                  <th style={th}>Room</th>
                  <th style={{ ...th, textAlign: "right" }}>HB claimed</th>
                  <th style={{ ...th, textAlign: "right" }}>HB received</th>
                  <th style={{ ...th, textAlign: "right" }}>Variance</th>
                  <th style={{ ...th, textAlign: "right" }}>Support (h)</th>
                  <th style={{ ...th, textAlign: "right" }}>Voids (d)</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.length === 0 ? (
                  <tr>
                    <td colSpan={10} style={{ padding: 14, color: "#7A8499", fontSize: 13 }}>
                      No tenants with activity in this month / scope.
                    </td>
                  </tr>
                ) : (
                  report.rows.map((r) => (
                    <tr key={r.tenant_id} style={{ borderTop: "1px solid #F3EEE7" }}>
                      <td style={td}>{r.tenant_name}</td>
                      <td style={{ ...td, fontFamily: MONO }}>{r.dob ?? "—"}</td>
                      <td style={{ ...td, fontFamily: MONO }}>{r.nino ?? "—"}</td>
                      <td style={td}>{r.property_name ?? "—"}</td>
                      <td style={{ ...td, fontFamily: MONO }}>{r.room_reference ?? "—"}</td>
                      <td style={{ ...td, textAlign: "right", fontFamily: MONO }}>
                        {fmtPence(r.hb_claimed_pence)}
                      </td>
                      <td style={{ ...td, textAlign: "right", fontFamily: MONO }}>
                        {fmtPence(r.hb_received_pence)}
                      </td>
                      <td
                        style={{
                          ...td,
                          textAlign: "right",
                          fontFamily: MONO,
                          color:
                            r.variance_pence === 0
                              ? "#1E7F4F"
                              : r.variance_pence < 0
                              ? "#B36B1F"
                              : "var(--navy, #0F1C2E)",
                        }}
                      >
                        {fmtPence(r.variance_pence)}
                      </td>
                      <td style={{ ...td, textAlign: "right", fontFamily: MONO }}>
                        {r.support_hours.toFixed(2)}
                      </td>
                      <td style={{ ...td, textAlign: "right", fontFamily: MONO }}>
                        {r.voids_days}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
              <tfoot>
                <tr style={{ borderTop: "2px solid var(--navy, #0F1C2E)", fontWeight: 700 }}>
                  <td style={td} colSpan={5}>
                    Totals
                  </td>
                  <td style={{ ...td, textAlign: "right", fontFamily: MONO }}>
                    {fmtPence(report.totals.hb_claimed_pence)}
                  </td>
                  <td style={{ ...td, textAlign: "right", fontFamily: MONO }}>
                    {fmtPence(report.totals.hb_received_pence)}
                  </td>
                  <td
                    style={{
                      ...td,
                      textAlign: "right",
                      fontFamily: MONO,
                      color:
                        report.totals.variance_pence === 0
                          ? "#1E7F4F"
                          : report.totals.variance_pence < 0
                          ? "#B36B1F"
                          : "var(--navy, #0F1C2E)",
                    }}
                  >
                    {fmtPence(report.totals.variance_pence)}
                  </td>
                  <td style={{ ...td, textAlign: "right", fontFamily: MONO }}>
                    {report.totals.support_hours.toFixed(2)}
                  </td>
                  <td style={{ ...td, textAlign: "right", fontFamily: MONO }}>
                    {report.totals.voids_days}
                  </td>
                </tr>
              </tfoot>
            </table>
          </section>
        </>
      )}
    </div>
  );
}

const filterLabel: React.CSSProperties = {
  fontSize: 11,
  color: "#7A8499",
  textTransform: "uppercase",
  letterSpacing: ".04em",
  fontWeight: 600,
};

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
  padding: "9px 16px",
  fontWeight: 600,
  fontSize: 13,
  cursor: "pointer",
  fontFamily: "'Sora', sans-serif",
};

const ghostBtn: React.CSSProperties = {
  background: "var(--amber, #E8A84C)",
  color: "var(--navy, #0F1C2E)",
  border: "none",
  borderRadius: 8,
  padding: "9px 16px",
  fontWeight: 600,
  fontSize: 13,
  cursor: "pointer",
  fontFamily: "'Sora', sans-serif",
  textDecoration: "none",
};

const th: React.CSSProperties = {
  padding: "8px",
  verticalAlign: "bottom",
};

const td: React.CSSProperties = {
  padding: "8px",
  verticalAlign: "middle",
};
