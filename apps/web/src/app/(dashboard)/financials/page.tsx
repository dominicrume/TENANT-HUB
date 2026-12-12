/**
 * Financials — the money the way a managing agent reads it (Matloob,
 * 2026-10-14) + the robustness an accountant expects (Rume, 2026-10-25):
 * rent roll, this month in and out with trend chips vs last month,
 * aged receivables (0-30 / 31-60 / 61-90 / 90+), 6-month collected trend,
 * by landlord + by property with a Statement link per row, and a CSV
 * export that drops every row of every table into a single file the
 * accountant can open in Excel. The ledger (every charge and payment) is
 * one click away.
 *
 * 164 — a month picker across the top and a Close Month workflow for
 * admins: closing a month writes a financial_period_locks row (migration
 * 075) which the BEFORE INSERT/UPDATE trigger uses to refuse back-dated
 * payments slipping into a sealed month.
 */
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { formatMoney, formatShortDate } from "../../../lib/format";
import { useAuth } from "../../../contexts/AuthContext";

interface Fin {
  monthStart: string;
  totals: {
    rentRollMonthly: number; activeTenancies: number;
    monthCharged: number; monthPaid: number;
    owed: number; inArrears: number;
    allTimeCharged: number; allTimePaid: number;
    prevMonthCharged: number; prevMonthPaid: number;
    collectionRatePct: number | null;
    // 124 — honest rent view, added alongside the old service-charges-based numbers.
    rent?: {
      dueMonth: number;
      paidMonth: number;
      collectionRatePct: number | null;
      note: string;
    };
  };
  agedReceivables: Record<"0-30" | "31-60" | "61-90" | "90+", { amount: number; count: number }>;
  trend: Array<{ month: string; charged: number; paid: number }>;
  byLandlord: Array<{ landlordId: string | null; landlord: string; properties: number; tenants: number; monthlyRoll: number; charged: number; paid: number }>;
  byProperty: Array<{ propertyId: string; property: string; landlord: string; tenants: number; monthlyRoll: number; charged: number; paid: number; balance: number }>;
  arrears: Array<{ tenantId: string; name: string; room: string | null; owed: number }>;
  recentPayments: Array<{ id: string; amount: number; payment_type: string; payment_date: string; full_name: string; tenant_id: string }>;
}

interface Lock { id: string; period_month: string; locked_at: string; locked_by: string | null; locked_by_name: string | null; note: string | null }

function firstOfThisMonth(): string {
  const d = new Date(); d.setDate(1);
  return d.toISOString().slice(0, 10);
}
function shiftMonth(ym1: string, delta: number): string {
  const [y, m] = ym1.split("-").map(Number);
  const d = new Date(Date.UTC(y!, (m! - 1) + delta, 1));
  return d.toISOString().slice(0, 10);
}

export default function FinancialsPage() {
  const { profile } = useAuth();
  const [data, setData] = useState<Fin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selectedMonth, setSelectedMonth] = useState<string>(firstOfThisMonth());
  const [locks, setLocks] = useState<Lock[]>([]);
  const [modalOpen, setModalOpen] = useState<boolean>(false);

  // Fetch the financials for the chosen month. Re-runs when the picker
  // moves; a change-month refresh never blanks a populated page (H8).
  useEffect(() => {
    let cancelled = false;
    setError(null);
    fetch(`/api/financials?month=${encodeURIComponent(selectedMonth)}`).then(async (r) => {
      const b = await r.json().catch(() => null);
      if (cancelled) return;
      if (!r.ok) setError(b?.error ?? "Couldn't load"); else setData(b);
    }).catch(() => { if (!cancelled) setError("Could not reach the server."); });
    return () => { cancelled = true; };
  }, [selectedMonth]);

  // Which months are already locked? Fetched once per page load, re-fetched after a close.
  const loadLocks = useCallback(() => {
    fetch("/api/financials/close-month").then(async (r) => {
      const b = await r.json().catch(() => null);
      if (r.ok && b?.locks) setLocks(b.locks as Lock[]);
    }).catch(() => { /* a user who can't see locks still gets the page */ });
  }, []);
  useEffect(() => { loadLocks(); }, [loadLocks]);

  const monthName = useMemo(() => data ? new Date(data.monthStart + "T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" }) : new Date(selectedMonth + "T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" }), [data, selectedMonth]);
  const selectedName = useMemo(() => new Date(selectedMonth + "T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" }), [selectedMonth]);
  const today = firstOfThisMonth();
  const isPast = selectedMonth < today;
  const isAdmin = profile?.role === "admin";
  const activeLock = useMemo(() => locks.find((l) => l.period_month.slice(0, 10) === selectedMonth) ?? null, [locks, selectedMonth]);

  if (error) return <div style={{ padding: "1.75rem" }}><p style={{ color: "var(--brick)" }}>{error}</p></div>;
  if (!data) return <div style={{ padding: "1.75rem" }}><p className="muted">Adding it up…</p></div>;

  const d = data; // narrow for closures below
  const { totals: t } = d;
  const empty = t.activeTenancies === 0 && d.byProperty.length === 0;

  function exportCsv() {
    const rows: string[][] = [];
    rows.push(["Section", "Field", "Value"]);
    rows.push(["totals", "Period", monthName]);
    rows.push(["totals", "Rent roll per month", String(t.rentRollMonthly)]);
    rows.push(["totals", "Active tenancies", String(t.activeTenancies)]);
    rows.push(["totals", "Charged this month", String(t.monthCharged)]);
    rows.push(["totals", "Collected this month", String(t.monthPaid)]);
    rows.push(["totals", "Collection rate %", t.collectionRatePct === null ? "" : String(t.collectionRatePct)]);
    rows.push(["totals", "Owed", String(t.owed)]);
    rows.push(["totals", "Tenants in arrears", String(t.inArrears)]);
    rows.push([]);
    rows.push(["aged", "Bucket", "Amount", "Charges"]);
    (["0-30", "31-60", "61-90", "90+"] as const).forEach((b) => rows.push(["aged", b, String(d.agedReceivables[b].amount), String(d.agedReceivables[b].count)]));
    rows.push([]);
    rows.push(["trend", "Month", "Charged", "Collected"]);
    d.trend.forEach((r) => rows.push(["trend", r.month, String(r.charged), String(r.paid)]));
    rows.push([]);
    rows.push(["by_landlord", "Landlord", "Properties", "Tenants", "Rent roll / month", "Charged (all time)", "Collected (all time)", "Balance"]);
    d.byLandlord.forEach((r) => rows.push(["by_landlord", r.landlord, String(r.properties), String(r.tenants), String(r.monthlyRoll), String(r.charged), String(r.paid), String(r.paid - r.charged)]));
    rows.push([]);
    rows.push(["by_property", "Property", "Landlord", "Tenants", "Rent roll / month", "Charged (all time)", "Collected (all time)", "Balance"]);
    d.byProperty.forEach((p) => rows.push(["by_property", p.property, p.landlord, String(p.tenants), String(p.monthlyRoll), String(p.charged), String(p.paid), String(p.balance)]));
    rows.push([]);
    rows.push(["arrears", "Tenant", "Room", "Owed"]);
    d.arrears.forEach((a) => rows.push(["arrears", a.name, a.room ?? "", String(a.owed)]));
    rows.push([]);
    rows.push(["payments", "Date", "Tenant", "Type", "Amount"]);
    d.recentPayments.forEach((p) => rows.push(["payments", p.payment_date, p.full_name, p.payment_type, String(p.amount)]));
    const csv = rows.map((r) => r.map((c) => /[",\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c).join(",")).join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = `financials-${new Date().toISOString().slice(0, 10)}.csv`; a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div style={{ padding: "1.75rem", maxWidth: 1100 }}>
      <div className="ch" style={{ padding: 0, marginBottom: 6, border: "none", flexWrap: "wrap", gap: 10 }}>
        <h1 style={{ margin: 0 }}>Financials</h1>
        <div className="btns">
          <button type="button" className="btn ghost sm" onClick={exportCsv} disabled={empty} title={empty ? "Nothing to export yet" : "Download every table as CSV"}>↓ Export CSV</button>
          <Link href="/ledger" className="btn ghost sm">Open the ledger</Link>
          <Link href="/ledger" className="rel sm">Record a payment</Link>
        </div>
      </div>

      {/* 164 — month picker + Close Month control. Prev/next chevrons bracket a
          month/year <select>; everything downstream (totals, rent band, aged,
          the trend row) honours selectedMonth. Right-side slot shows either
          the Locked badge (amber pill, padlock + who/when) or the Close month
          button (navy bg, amber text), depending on role + lock state. */}
      <MonthPicker selected={selectedMonth} onChange={setSelectedMonth} />
      <div className="ch" style={{ padding: 0, marginBottom: 12, border: "none", gap: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ color: "var(--navy)", fontWeight: 600, fontFamily: "Sora, system-ui, sans-serif" }}>Period</span>
          <span style={{ color: "var(--slate)", fontFamily: "Sora, system-ui, sans-serif" }}>{selectedName}</span>
        </div>
        <div>
          {activeLock ? (
            <span
              title={activeLock.note ?? undefined}
              style={{
                display: "inline-flex", alignItems: "center", gap: 6,
                padding: "4px 10px", borderRadius: 999,
                background: "rgba(232,168,76,.15)",
                color: "var(--navy)",
                fontFamily: "Sora, system-ui, sans-serif",
                fontSize: 12.5, fontWeight: 600,
                border: "1px solid rgba(232,168,76,.5)",
              }}
            >
              <span aria-hidden="true">🔒</span>
              Locked on {new Date(activeLock.locked_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
              {activeLock.locked_by_name ? ` by ${activeLock.locked_by_name}` : ""}
            </span>
          ) : isAdmin && isPast ? (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              style={{
                padding: "6px 14px", borderRadius: 8,
                background: "var(--navy)", color: "var(--amber)",
                border: "1px solid var(--navy)",
                fontFamily: "Sora, system-ui, sans-serif",
                fontWeight: 600, fontSize: 13, cursor: "pointer",
              }}
            >Close month</button>
          ) : null}
        </div>
      </div>

      <p className="sub">Rent roll, {monthName}, and who owes what — by landlord and by property. Export the lot for your accountant any time.</p>

      {modalOpen && (
        <CloseMonthModal
          periodMonth={selectedMonth}
          periodName={selectedName}
          onClose={() => setModalOpen(false)}
          onClosed={() => { setModalOpen(false); loadLocks(); }}
        />
      )}

      {empty && (
        <section className="card" style={{ marginBottom: 18 }}>
          <div className="li"><div className="body">
            <b>Nothing to charge yet.</b>
            <p>Finances show up here as soon as there&apos;s an active tenancy on a room. Add a landlord → add a property → add a room → put a tenant in it, and the first rent roll + charge figures appear here on the next page load.</p>
          </div></div>
        </section>
      )}

      {/* 124 — Rent roll band. The honest numbers go first (rent expected vs
          rent collected), computed live from active tenancies and rent_payments.
          The second band keeps the old service-charges numbers for continuity
          but labels them as "support fees" so nobody mistakes them for rent. */}
      <div className="stats" style={{ marginTop: 0, marginBottom: 14 }}>
        <KPI k="Rent expected" v={formatMoney(t.rent?.dueMonth ?? t.rentRollMonthly)} m={`a month, from ${t.activeTenancies} active tenanc${t.activeTenancies === 1 ? "y" : "ies"}`} />
        <KPI k={`Rent collected in ${monthName.split(" ")[0]}`} v={formatMoney(t.rent?.paidMonth ?? 0)} tone="live" m={t.rent?.collectionRatePct === null || t.rent?.collectionRatePct === undefined ? "no rent due this month" : `${t.rent.collectionRatePct}% of expected · excl. manual credits`} />
        <Link href="/ledger" className="stat"><div className="k">Owed</div><div className={`v${t.owed > 0 ? " money" : ""}`}>{formatMoney(t.owed)}</div><div className="m">{t.inArrears === 0 ? "nobody is behind" : `${t.inArrears} tenant${t.inArrears === 1 ? "" : "s"} behind`}</div></Link>
      </div>

      <div className="stats" style={{ marginTop: 0, marginBottom: 14, opacity: 0.85 }}>
        <KPI k={`Support fees charged in ${monthName.split(" ")[0]}`} v={formatMoney(t.monthCharged)} m={"from service_charges — the £15 weekly support fee, not rent"} delta={pct(t.monthCharged, t.prevMonthCharged)} />
        <KPI k={`Support fees collected in ${monthName.split(" ")[0]}`} v={formatMoney(t.monthPaid)} m={t.collectionRatePct === null ? "nothing charged yet" : `${t.collectionRatePct}% of what was charged`} delta={pct(t.monthPaid, t.prevMonthPaid)} />
      </div>

      {/* Aged receivables — the view an accountant opens the page expecting. */}
      <section className="card fin-aged" style={{ marginBottom: 14 }}>
        <div className="ch"><h3>Aged receivables</h3><span className="muted" style={{ fontSize: 12 }}>unpaid charges, by how long they&apos;ve been owed</span></div>
        <div className="aged-grid">
          {(["0-30", "31-60", "61-90", "90+"] as const).map((b) => {
            const row = d.agedReceivables[b];
            const tone = b === "0-30" ? "ok" : b === "31-60" ? "warn" : "attn";
            return (
              <div key={b} className={`aged-cell ${tone}`}>
                <small>{b} days</small>
                <b>{formatMoney(row.amount)}</b>
                <span>{row.count === 0 ? "nothing in this bucket" : `${row.count} charge${row.count === 1 ? "" : "s"}`}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Six-month collected trend — inline SVG, same amber / live-green vocabulary as everywhere else. */}
      <section className="card" style={{ marginBottom: 14 }}>
        <div className="ch"><h3>Last six months</h3><span className="muted" style={{ fontSize: 12 }}>charged bars, collected line</span></div>
        <div style={{ padding: 14 }}>
          <TrendChart points={d.trend} />
        </div>
      </section>

      <section className="card" style={{ marginBottom: 14 }}>
        <div className="ch"><h3>By landlord</h3><span className="muted">all time</span></div>
        {d.byLandlord.length === 0 ? (
          <div className="li"><p className="muted">No landlord figures yet — add a landlord and give them properties.</p></div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="fin-tbl">
              <thead><tr><th style={th}>Landlord</th><th style={thR}>Properties</th><th style={thR}>Tenants</th><th style={thR}>Rent roll / month</th><th style={thR}>Charged</th><th style={thR}>Collected</th><th style={thR}>Balance</th><th style={th}></th></tr></thead>
              <tbody>{d.byLandlord.map((r) => { const bal = r.paid - r.charged; return (
                <tr key={r.landlordId ?? "none"}>
                  <td style={td}>{r.landlordId ? <Link href={`/landlords/${r.landlordId}`} style={{ color: "var(--navy)", fontWeight: 600 }}>{r.landlord}</Link> : <span className="muted">{r.landlord}</span>}</td>
                  <td style={tdR}>{r.properties}</td><td style={tdR}>{r.tenants}</td><td style={tdR}>{formatMoney(r.monthlyRoll)}</td><td style={tdR}>{formatMoney(r.charged)}</td><td style={{ ...tdR, color: "var(--live)" }}>{formatMoney(r.paid)}</td>
                  <td style={{ ...tdR, color: bal < 0 ? "var(--brick)" : "var(--live)", fontWeight: 600 }}>{bal < 0 ? "-" : ""}{formatMoney(Math.abs(bal))}</td>
                  <td style={{ ...td, textAlign: "right" }}>{r.landlordId ? <Link href={`/landlords/${r.landlordId}`} className="btn ghost sm" style={{ padding: "4px 10px", minHeight: 28 }}>Statement</Link> : null}</td>
                </tr>); })}</tbody>
            </table>
          </div>
        )}
      </section>

      <section className="card" style={{ marginBottom: 14 }}>
        <div className="ch"><h3>By property</h3><span className="muted">all time</span></div>
        {d.byProperty.length === 0 ? (
          <div className="li"><p className="muted">No properties yet.</p></div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table className="fin-tbl">
              <thead><tr><th style={th}>Property</th><th style={th}>Landlord</th><th style={thR}>Tenants</th><th style={thR}>Rent roll / month</th><th style={thR}>Charged</th><th style={thR}>Collected</th><th style={thR}>Balance</th><th style={th}></th></tr></thead>
              <tbody>{d.byProperty.map((p) => (
                <tr key={p.propertyId}>
                  <td style={td}><Link href={`/properties/${p.propertyId}`} style={{ color: "var(--navy)", fontWeight: 600 }}>{p.property}</Link></td><td style={td} className="muted">{p.landlord}</td>
                  <td style={tdR}>{p.tenants}</td><td style={tdR}>{formatMoney(p.monthlyRoll)}</td><td style={tdR}>{formatMoney(p.charged)}</td><td style={{ ...tdR, color: "var(--live)" }}>{formatMoney(p.paid)}</td>
                  <td style={{ ...tdR, color: p.balance < 0 ? "var(--brick)" : "var(--live)", fontWeight: 600 }}>{p.balance < 0 ? "-" : ""}{formatMoney(Math.abs(p.balance))}</td>
                  <td style={{ ...td, textAlign: "right" }}><Link href={`/properties/${p.propertyId}`} className="btn ghost sm" style={{ padding: "4px 10px", minHeight: 28 }}>Statement</Link></td>
                </tr>))}</tbody>
            </table>
          </div>
        )}
      </section>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 14 }}>
        <section className="card">
          <div className="ch"><h3>Behind on rent</h3><span className={d.arrears.length === 0 ? "muted" : ""} style={{ color: d.arrears.length > 0 ? "var(--brick)" : undefined }}>{d.arrears.length}</span></div>
          {d.arrears.length === 0 ? <div className="li"><p className="muted">Nobody. All tenancies are square with the ledger.</p></div> : d.arrears.map((a) => (
            <Link key={a.tenantId} href={`/tenants/${a.tenantId}?tab=ledger`} className="li row"><div className="body"><b>{a.name}</b><p>{a.room ?? "No room"}</p></div><b style={{ color: "var(--brick)" }}>{formatMoney(a.owed)}</b></Link>
          ))}
        </section>
        <section className="card">
          <div className="ch"><h3>Latest payments</h3><span className="muted">{d.recentPayments.length === 0 ? "none" : d.recentPayments.length}</span></div>
          {d.recentPayments.length === 0 ? <div className="li"><p className="muted">Record one — + Record a payment above — and it lands here with the tenant and the date.</p></div> : d.recentPayments.map((p) => (
            <Link key={p.id} href={`/tenants/${p.tenant_id}?tab=ledger`} className="li row"><div className="body"><b>{p.full_name}</b><p>{p.payment_type} · {formatShortDate(p.payment_date)}</p></div><b style={{ color: "var(--live)" }}>{formatMoney(p.amount)}</b></Link>
          ))}
        </section>
      </div>
    </div>
  );
}

function pct(now: number, prev: number): { pct: number; dir: "up" | "down" | "flat" } | null {
  if (prev === 0) return now > 0 ? { pct: 100, dir: "up" } : null;
  const delta = (now - prev) / prev;
  if (Math.abs(delta) < 0.01) return { pct: 0, dir: "flat" };
  return { pct: Math.round(Math.abs(delta) * 100), dir: delta > 0 ? "up" : "down" };
}

function KPI({ k, v, m, tone, delta }: { k: string; v: string; m: string; tone?: "live"; delta?: { pct: number; dir: "up" | "down" | "flat" } | null }) {
  return (
    <div className="stat">
      <div className="k" style={{ display: "flex", alignItems: "center", gap: 6 }}>
        {k}
        {delta && <span style={{ fontSize: 10.5, fontWeight: 700, padding: "1px 6px", borderRadius: 999, background: delta.dir === "up" ? "rgba(46,158,107,.12)" : delta.dir === "down" ? "rgba(178,74,49,.12)" : "rgba(92,102,115,.1)", color: delta.dir === "up" ? "var(--live)" : delta.dir === "down" ? "var(--brick)" : "var(--slate)" }}>{delta.dir === "up" ? "↑" : delta.dir === "down" ? "↓" : "="}{delta.pct}% vs last</span>}
      </div>
      <div className="v" style={{ color: tone === "live" ? "var(--live)" : undefined }}>{v}</div>
      <div className="m">{m}</div>
    </div>
  );
}

function TrendChart({ points }: { points: Array<{ month: string; charged: number; paid: number }> }) {
  const W = 700, H = 160, PAD = { top: 10, right: 10, bottom: 24, left: 44 };
  const iw = W - PAD.left - PAD.right, ih = H - PAD.top - PAD.bottom;
  const max = Math.max(1, ...points.map((p) => Math.max(p.charged, p.paid)));
  const bw = iw / Math.max(1, points.length) * 0.6;
  const step = iw / Math.max(1, points.length);
  const x = (i: number) => PAD.left + step * (i + 0.5);
  const y = (v: number) => PAD.top + ih - (v / max) * ih;
  const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"}${x(i)},${y(p.paid)}`).join(" ");
  const yTicks = [0, max / 2, max];
  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" preserveAspectRatio="xMidYMid meet" style={{ overflow: "visible" }}>
      {yTicks.map((v, i) => (<g key={i}>
        <line x1={PAD.left} x2={W - PAD.right} y1={y(v)} y2={y(v)} stroke="var(--line)" strokeDasharray="2 3" />
        <text x={PAD.left - 6} y={y(v) + 4} fontSize="10" fill="var(--slate-2)" textAnchor="end" fontFamily="var(--font-jetbrains-mono), monospace">£{Math.round(v).toLocaleString("en-GB")}</text>
      </g>))}
      {points.map((p, i) => (
        <g key={i}>
          <rect x={x(i) - bw / 2} y={y(p.charged)} width={bw} height={Math.max(0, PAD.top + ih - y(p.charged))} fill="var(--amber)" rx={3} opacity={0.9} />
          <text x={x(i)} y={H - 8} fontSize="10.5" fill="var(--slate)" textAnchor="middle">{new Date(p.month + "-01").toLocaleDateString("en-GB", { month: "short" })}</text>
        </g>
      ))}
      <path d={linePath} fill="none" stroke="var(--live)" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" />
      {points.map((p, i) => <circle key={`c${i}`} cx={x(i)} cy={y(p.paid)} r={3} fill="var(--live)" />)}
      <g transform={`translate(${W - PAD.right - 160},${PAD.top})`}>
        <rect x={0} y={0} width={10} height={10} fill="var(--amber)" rx={2} /><text x={16} y={9} fontSize="11" fill="var(--slate)">Charged</text>
        <rect x={80} y={4} width={10} height={2} fill="var(--live)" /><circle cx={85} cy={5} r={3} fill="var(--live)" /><text x={100} y={9} fontSize="11" fill="var(--slate)">Collected</text>
      </g>
    </svg>
  );
}

const th: React.CSSProperties = { padding: "10px 14px", fontWeight: 600, whiteSpace: "nowrap", textAlign: "left", color: "var(--slate)" };
const thR: React.CSSProperties = { ...th, textAlign: "right" };
const td: React.CSSProperties = { padding: "10px 14px" };
const tdR: React.CSSProperties = { ...td, textAlign: "right", fontFamily: "'JetBrains Mono', monospace" };

/**
 * 164 — MonthPicker. Prev/next chevrons bracket a month/year dropdown.
 * Options go from 24 months ago to 3 months into the future so edits to
 * the near future still work; the picker clamps to this range on prev/next.
 * Left-aligned navy label and Sora font everywhere — no Tailwind blue/red.
 */
function MonthPicker({ selected, onChange }: { selected: string; onChange: (ym: string) => void }) {
  const options = useMemo(() => {
    const out: Array<{ value: string; label: string }> = [];
    const today = new Date(); today.setDate(1);
    for (let i = -24; i <= 3; i++) {
      const d = new Date(Date.UTC(today.getFullYear(), today.getMonth() + i, 1));
      const value = d.toISOString().slice(0, 10);
      const label = d.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
      out.push({ value, label });
    }
    return out;
  }, []);
  const minV = options[0]!.value;
  const maxV = options[options.length - 1]!.value;
  const nav = (delta: number) => {
    const [y, m] = selected.split("-").map(Number);
    const next = new Date(Date.UTC(y!, (m! - 1) + delta, 1)).toISOString().slice(0, 10);
    if (next < minV || next > maxV) return;
    onChange(next);
  };
  const atMin = selected <= minV;
  const atMax = selected >= maxV;
  const chev: React.CSSProperties = {
    width: 32, height: 32, display: "inline-flex", alignItems: "center", justifyContent: "center",
    borderRadius: 8, border: "1px solid var(--line, #e5e1dc)", background: "var(--surface, #fff)",
    color: "var(--navy)", cursor: "pointer", fontFamily: "Sora, system-ui, sans-serif",
  };
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
      <button type="button" aria-label="Previous month" onClick={() => nav(-1)} disabled={atMin} style={{ ...chev, opacity: atMin ? 0.4 : 1 }}>‹</button>
      <select
        aria-label="Period"
        value={selected}
        onChange={(e) => onChange(e.target.value)}
        style={{
          padding: "6px 12px", borderRadius: 8,
          border: "1px solid var(--line, #e5e1dc)", background: "var(--surface, #fff)",
          color: "var(--navy)", fontFamily: "Sora, system-ui, sans-serif",
          fontSize: 14, fontWeight: 500,
        }}
      >
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
      <button type="button" aria-label="Next month" onClick={() => nav(1)} disabled={atMax} style={{ ...chev, opacity: atMax ? 0.4 : 1 }}>›</button>
    </div>
  );
}

/**
 * 164 — CloseMonthModal. Requires the admin to re-type "<Month YYYY>" to
 * arm the primary button, then POSTs /api/financials/close-month. The
 * backend is idempotent, so a double-submit never breaks: a replay just
 * returns { alreadyLocked: true }.
 */
function CloseMonthModal({
  periodMonth, periodName, onClose, onClosed,
}: {
  periodMonth: string; periodName: string;
  onClose: () => void; onClosed: () => void;
}) {
  const [confirm, setConfirm] = useState<string>("");
  const [note, setNote] = useState<string>("");
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [err, setErr] = useState<string | null>(null);
  const armed = confirm.trim() === periodName;

  async function submit() {
    if (!armed || submitting) return;
    setSubmitting(true); setErr(null);
    try {
      const r = await fetch("/api/financials/close-month", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ period_month: periodMonth, note: note.trim() || undefined }),
      });
      const b = await r.json().catch(() => null);
      if (!r.ok) { setErr(b?.error ?? "Could not close the month."); return; }
      onClosed();
    } catch {
      setErr("Could not reach the server.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Close ${periodName}`}
      style={{
        position: "fixed", inset: 0, zIndex: 50,
        background: "rgba(15,28,46,.5)",
        display: "flex", alignItems: "center", justifyContent: "center",
        padding: 16,
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: "100%", maxWidth: 480,
          background: "var(--surface, #fff)", color: "var(--navy)",
          borderRadius: 12, padding: 22,
          fontFamily: "Sora, system-ui, sans-serif",
          boxShadow: "0 20px 50px rgba(15,28,46,.25)",
        }}
      >
        <h3 style={{ margin: "0 0 10px 0", color: "var(--navy)" }}>Close {periodName}</h3>
        <p style={{ margin: "0 0 14px 0", color: "var(--slate)", fontSize: 14, lineHeight: 1.5 }}>
          Closing {periodName} prevents any back-dated edits for that month. This cannot
          be undone without a database admin.
        </p>

        <label style={{ display: "block", marginBottom: 10 }}>
          <span style={{ display: "block", fontSize: 13, color: "var(--navy)", marginBottom: 4 }}>
            Type <b>{periodName}</b> to confirm:
          </span>
          <input
            autoFocus
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            placeholder={periodName}
            style={{
              width: "100%", padding: "8px 10px", borderRadius: 8,
              border: "1px solid var(--line, #e5e1dc)",
              background: "var(--cream, #F8F4EF)", color: "var(--navy)",
              fontFamily: "Sora, system-ui, sans-serif", fontSize: 14,
            }}
          />
        </label>

        <label style={{ display: "block", marginBottom: 14 }}>
          <span style={{ display: "block", fontSize: 13, color: "var(--navy)", marginBottom: 4 }}>
            Note (optional)
          </span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            maxLength={500}
            style={{
              width: "100%", padding: "8px 10px", borderRadius: 8,
              border: "1px solid var(--line, #e5e1dc)",
              background: "var(--cream, #F8F4EF)", color: "var(--navy)",
              fontFamily: "Sora, system-ui, sans-serif", fontSize: 14,
              resize: "vertical",
            }}
          />
        </label>

        {err && <p style={{ color: "var(--brick, #b24a31)", fontSize: 13, margin: "0 0 10px 0" }}>{err}</p>}

        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            style={{
              padding: "8px 14px", borderRadius: 8,
              background: "transparent", color: "var(--navy)",
              border: "1px solid var(--line, #e5e1dc)",
              fontFamily: "Sora, system-ui, sans-serif", fontWeight: 500,
              cursor: submitting ? "not-allowed" : "pointer",
            }}
          >Cancel</button>
          <button
            type="button"
            onClick={submit}
            disabled={!armed || submitting}
            style={{
              padding: "8px 16px", borderRadius: 8,
              background: "var(--amber, #E8A84C)", color: "var(--navy)",
              border: "1px solid var(--amber, #E8A84C)",
              fontFamily: "Sora, system-ui, sans-serif", fontWeight: 600,
              cursor: (armed && !submitting) ? "pointer" : "not-allowed",
              opacity: (armed && !submitting) ? 1 : 0.5,
            }}
          >{submitting ? "Closing…" : "Close month"}</button>
        </div>
      </div>
    </div>
  );
}
