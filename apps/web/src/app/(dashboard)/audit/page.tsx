/**
 * 159 — "What the system did" page.
 *
 * Rume, 2026-12-11: "This place of what the system did, this is AI
 * explainability — let's make it clear, decluttered, informative." The
 * page used to read as a developer log: big navy header, a mechanical
 * impact strip, then a 200-row table of timestamp/action/table/hash.
 *
 * Now reads as a weekly recap: one plain-English headline on top
 * ("this week your system handled N writes for you, saving ~X of your
 * week"), then collapsible day groups with one-sentence summaries
 * ("Yesterday: 1 tenant placed, 3 documents filed, 2 consents signed"),
 * and filter chips (Who did it &middot; What kind of thing) instead of
 * dropdowns. Raw rows + hash chain live inside each day's disclosure
 * for the auditor who needs them. API unchanged — presentation layer only.
 */
"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useAuth } from "../../../contexts/AuthContext";
import { truncateHash } from "../../../lib/format";
import { summariseRows, type AuditRow } from "../../../lib/audit-summarise";

interface ImpactLine { key: string; label: string; count: number; minutes: number }
interface Impact { days: number; since: string; lines: ImpactLine[]; totalMinutes: number; method: string }

const MAJOR_TABLES = ["tenants", "tenancies", "tenant_forms", "tenant_documents", "tenant_consents", "sessions", "diary_entries"];

const card: React.CSSProperties = {
  background: "#FFFFFF",
  border: "1px solid #EDE8E1",
  borderRadius: 12,
  padding: 20,
  marginBottom: 16,
};

const chipLabel: React.CSSProperties = {
  fontSize: 10.5,
  fontWeight: 700,
  color: "#5C6673",
  textTransform: "uppercase",
  letterSpacing: ".05em",
  marginBottom: 6,
};

const chipBase: React.CSSProperties = {
  padding: "5px 12px",
  borderRadius: 999,
  fontSize: 12.5,
  cursor: "pointer",
  fontFamily: "inherit",
  lineHeight: 1.4,
};

const chipOn: React.CSSProperties = { ...chipBase, background: "#0F1C2E", color: "#F8F4EF", fontWeight: 600, border: "1px solid #0F1C2E" };
const chipOff: React.CSSProperties = { ...chipBase, background: "#F8F4EF", color: "#5C6673", fontWeight: 500, border: "1px solid #EDE8E1" };

const rawGridCols = "150px 90px 1fr 1fr 110px";

export default function AuditLogPage() {
  const { profile } = useAuth();
  const searchParams = useSearchParams();
  const [rows, setRows] = useState<AuditRow[]>([]);
  const [impact, setImpact] = useState<Impact | null>(null);
  const [whoFilter, setWhoFilter] = useState<Set<string>>(new Set());
  const [whatFilter, setWhatFilter] = useState<Set<string>>(new Set());

  // Drill-downs arriving from the dashboard's impact card (by agent, by
  // table, or "everything the agents did") still pass through as query
  // params, so a click there still narrows the list here.
  const initialAgent = searchParams.get("agent") ?? "";
  const initialTable = searchParams.get("table") ?? "";
  const systemOnly = searchParams.get("system") === "1";
  const fromParam = searchParams.get("from") ?? "";

  useEffect(() => {
    const params = new URLSearchParams({ limit: "200" });
    if (fromParam) params.set("from", fromParam);
    if (initialAgent) params.set("agent", initialAgent);
    if (initialTable) params.set("table", initialTable);
    if (systemOnly) params.set("system", "1");
    fetch(`/api/audit-logs?${params}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setRows(Array.isArray(d) ? d : []))
      .catch(() => {});
  }, [fromParam, initialAgent, initialTable, systemOnly]);

  useEffect(() => {
    fetch("/api/metrics/impact")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j && setImpact(j as Impact))
      .catch(() => {});
  }, []);

  const filtered = useMemo(() => rows.filter((r) => {
    if (whoFilter.size > 0) {
      const actor = r.user_name ?? "system";
      if (!whoFilter.has(actor)) return false;
    }
    if (whatFilter.size > 0 && !whatFilter.has(r.table_name)) return false;
    return true;
  }), [rows, whoFilter, whatFilter]);

  const days = useMemo(() => summariseRows(filtered), [filtered]);

  const uniqueActors = useMemo(() => {
    const s = new Set<string>();
    for (const r of rows) s.add(r.user_name ?? "system");
    return Array.from(s).sort();
  }, [rows]);

  const majorTablesInData = useMemo(() => {
    const present = new Set(rows.map((r) => r.table_name));
    return MAJOR_TABLES.filter((t) => present.has(t));
  }, [rows]);

  // Weekly rollup for the headline. Count real audit rows this week, and
  // scale the 30-day minutes estimate proportionally so the sentence
  // matches the current filter selection where possible.
  const weeklyCount = useMemo(() => {
    const cutoff = Date.now() - 7 * 24 * 60 * 60 * 1000;
    return filtered.filter((r) => new Date(r.created_at).getTime() > cutoff).length;
  }, [filtered]);
  const weeklyMinutes = impact && impact.days > 0 ? Math.round((impact.totalMinutes * 7) / impact.days) : 0;
  const weeklyMinutesLabel = weeklyMinutes >= 60 ? `${(weeklyMinutes / 60).toFixed(1)} hours` : `${weeklyMinutes} min`;

  function exportCsv() {
    const header = "timestamp,action,table,user,tenant,hash\n";
    const body = filtered
      .map((r) => [r.created_at, r.action, r.table_name, r.user_name ?? "", r.tenant_id ?? "", r.blockchain_hash ?? ""].join(","))
      .join("\n");
    const url = URL.createObjectURL(new Blob([header + body], { type: "text/csv" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "audit-log.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  function toggleWho(name: string) {
    setWhoFilter((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name); else next.add(name);
      return next;
    });
  }
  function toggleWhat(t: string) {
    setWhatFilter((prev) => {
      const next = new Set(prev);
      if (next.has(t)) next.delete(t); else next.add(t);
      return next;
    });
  }

  const activeDrillChips = initialAgent || initialTable || systemOnly;

  return (
    <div style={{ padding: "1.75rem", fontFamily: "'Sora', sans-serif", maxWidth: 960 }}>
      {/* ------------------------------------------------------------------
          Headline &mdash; one plain-English sentence, with a disclosure for the
          "why that number" working.
      ------------------------------------------------------------------ */}
      <section style={card}>
        <p style={{ fontSize: 11.5, fontWeight: 700, color: "#C6871F", textTransform: "uppercase", letterSpacing: ".08em", margin: "0 0 10px" }}>
          What the system did
        </p>
        <h1 style={{ fontSize: 22, color: "#0F1C2E", fontWeight: 600, margin: 0, lineHeight: 1.4 }}>
          This week, your system handled{" "}
          <b style={{ color: "#0F1C2E" }}>{weeklyCount.toLocaleString("en-GB")} write{weeklyCount === 1 ? "" : "s"}</b> for you
          {weeklyMinutes > 0 && (
            <> &mdash; saving <b style={{ color: "#0F1C2E" }}>about {weeklyMinutesLabel} of your week</b></>
          )}.
        </h1>
        {impact && (
          <details style={{ marginTop: 14 }}>
            <summary style={{ cursor: "pointer", color: "#C6871F", fontSize: 13, fontWeight: 600 }}>
              Why that number
            </summary>
            <div style={{ marginTop: 10, fontSize: 13, color: "#5C6673", lineHeight: 1.65 }}>
              <p style={{ margin: "0 0 8px" }}>
                <b style={{ color: "#0F1C2E" }}>Counted how.</b> One row in the hash-chained audit trail is one write. The figure above counts the last seven days in this workspace.
              </p>
              <p style={{ margin: "0 0 8px" }}>
                <b style={{ color: "#0F1C2E" }}>Minutes assumed.</b> Each kind of action has a stated by-hand estimate (filing a form is about 2 min, chasing housing benefit about 10 min, writing the morning digest about 15 min). Never dressed up as measured time.
              </p>
              <p style={{ margin: 0 }}>
                <b style={{ color: "#0F1C2E" }}>Read the method.</b> {impact.method}
              </p>
            </div>
          </details>
        )}
        {activeDrillChips && (
          <p style={{ marginTop: 12, fontSize: 12.5, color: "#5C6673" }}>
            Narrowed from the dashboard:{" "}
            {initialAgent && <code style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, background: "#F8F4EF", padding: "2px 6px", borderRadius: 4 }}>agent={initialAgent}</code>}{" "}
            {initialTable && <code style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, background: "#F8F4EF", padding: "2px 6px", borderRadius: 4 }}>table={initialTable}</code>}{" "}
            {systemOnly && <code style={{ fontFamily: "'JetBrains Mono', monospace", fontSize: 12, background: "#F8F4EF", padding: "2px 6px", borderRadius: 4 }}>system only</code>}
          </p>
        )}
      </section>

      {/* ------------------------------------------------------------------
          Filter chips &mdash; multi-select OR within each row.
      ------------------------------------------------------------------ */}
      <section style={card}>
        <div style={{ marginBottom: 14 }}>
          <div style={chipLabel}>Who</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            <button type="button" onClick={() => setWhoFilter(new Set())} style={whoFilter.size === 0 ? chipOn : chipOff}>All</button>
            {uniqueActors.map((a) => (
              <button key={a} type="button" onClick={() => toggleWho(a)} style={whoFilter.has(a) ? chipOn : chipOff}>{a}</button>
            ))}
          </div>
        </div>
        <div>
          <div style={chipLabel}>What</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            <button type="button" onClick={() => setWhatFilter(new Set())} style={whatFilter.size === 0 ? chipOn : chipOff}>All</button>
            {majorTablesInData.map((t) => (
              <button key={t} type="button" onClick={() => toggleWhat(t)} style={whatFilter.has(t) ? chipOn : chipOff}>{t.replace(/_/g, " ")}</button>
            ))}
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------------------
          Day groups. Last 3 days open; older days collapsed.
      ------------------------------------------------------------------ */}
      {days.length === 0 ? (
        <section style={card}>
          <p style={{ color: "#5C6673", margin: 0, fontSize: 14 }}>
            No writes match those filters.
          </p>
        </section>
      ) : (
        days.map((day, i) => (
          <section key={day.dateKey} style={card}>
            <h2 style={{ fontSize: 16, fontWeight: 700, color: "#0F1C2E", margin: "0 0 10px", display: "flex", alignItems: "baseline", gap: 10 }}>
              <span>{day.label}</span>
              <span style={{ color: "#5C6673", fontSize: 13, fontWeight: 500 }}>
                {day.rows.length} write{day.rows.length === 1 ? "" : "s"}
              </span>
            </h2>
            {day.sentences.length > 0 && (
              <ul style={{ margin: "0 0 12px 18px", padding: 0, color: "#0F1C2E", fontSize: 14, lineHeight: 1.75 }}>
                {day.sentences.map((s, idx) => (
                  <li key={idx}>{s}</li>
                ))}
              </ul>
            )}
            <details open={i < 3}>
              <summary style={{ cursor: "pointer", color: "#0F1C2E", fontSize: 12.5, fontWeight: 600, padding: "6px 0" }}>
                Show the raw rows
              </summary>
              <div style={{ marginTop: 10 }}>
                <div style={{ display: "grid", gridTemplateColumns: rawGridCols, fontSize: 10.5, color: "#7A8499", textTransform: "uppercase", fontWeight: 700, letterSpacing: ".05em", gap: "6px 10px", paddingBottom: 6, borderBottom: "1px solid #EDE8E1" }}>
                  <span>Timestamp</span>
                  <span>Action</span>
                  <span>Table</span>
                  <span>User</span>
                  <span>Hash</span>
                </div>
                {day.rows.map((r) => (
                  <div key={r.id} style={{ display: "grid", gridTemplateColumns: rawGridCols, fontSize: 12, borderTop: "1px solid #F3EEE7", padding: "7px 0", gap: "6px 10px", alignItems: "baseline" }}>
                    <span style={{ fontFamily: "'JetBrains Mono', monospace", color: "#5C6673" }}>
                      {new Date(r.created_at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit" })}
                    </span>
                    <span style={{ fontSize: 10.5, fontWeight: 700, color: "#0F1C2E", letterSpacing: ".04em" }}>{r.action}</span>
                    <span style={{ color: "#0F1C2E" }}>{r.table_name}</span>
                    <span style={{ color: "#5C6673" }}>
                      {r.user_name ?? <span style={{ color: "#8A93A0" }}>system</span>}
                    </span>
                    <span style={{ fontFamily: "'JetBrains Mono', monospace", color: "#5C6673" }} title={r.blockchain_hash ?? undefined}>
                      {truncateHash(r.blockchain_hash, 8)}
                    </span>
                  </div>
                ))}
              </div>
            </details>
          </section>
        ))
      )}

      {/* ------------------------------------------------------------------
          Export link at the bottom (managers only, same as before).
      ------------------------------------------------------------------ */}
      {profile?.role === "manager" && (
        <p style={{ marginTop: 24, fontSize: 13, color: "#5C6673" }}>
          <button
            type="button"
            onClick={exportCsv}
            style={{ background: "none", border: "none", padding: 0, color: "#C6871F", fontWeight: 600, cursor: "pointer", fontFamily: "inherit", fontSize: 13, textDecoration: "underline" }}
          >
            Export the working (CSV)
          </button>
          {" "}&mdash; one row per write, with hash and signer, for the whole filtered window.
        </p>
      )}
    </div>
  );
}
