"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useTenants } from "../../hooks/useTenants";
import { greeting } from "../../lib/format";
import { toast } from "../../lib/toast";

interface WeekSession {
  id: string;
  tenant_id: string;
  kind: string | null;
  attended: boolean | null;
}

type LogKind = "wellbeing_check" | "support_session" | "missed";

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
}

const MISSED_REASONS = [
  "Tenant not home / no answer",
  "Tenant cancelled / refused",
  "Staff unavailable",
  "Other",
] as const;

export function SupportWorkerDashboard({ firstName }: { firstName?: string }) {
  const { tenants, loading, error } = useTenants();
  const [weekSessions, setWeekSessions] = useState<WeekSession[]>([]);
  const [search, setSearch] = useState("");
  const [fabOpen, setFabOpen] = useState(false);
  const [pickKind, setPickKind] = useState<LogKind | null>(null);
  const [logTarget, setLogTarget] = useState<{ id: string; full_name: string; kind: LogKind } | null>(null);
  const [missedReason, setMissedReason] = useState<string>(MISSED_REASONS[0]);
  const [mode, setMode] = useState<"in_person" | "phone" | "text" | "video">("in_person");
  const [notes, setNotes] = useState("");
  const [proofFile, setProofFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);

  const loadSessions = useCallback(async () => {
    try {
      const r = await fetch("/api/sessions?thisWeek=true", { cache: "no-store" });
      if (r.ok) {
        const d = await r.json();
        setWeekSessions(Array.isArray(d) ? d : []);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    void loadSessions();
  }, [loadSessions]);

  const activeTenants = useMemo(() => tenants.filter((t) => t.is_active), [tenants]);

  const progressByTenant = useMemo(() => {
    const map = new Map<string, { sessions: number; welfare: number }>();
    for (const s of weekSessions) {
      if (s.attended === false) continue;
      const cur = map.get(s.tenant_id) ?? { sessions: 0, welfare: 0 };
      if (s.kind === "wellbeing_check") cur.welfare++;
      else cur.sessions++;
      map.set(s.tenant_id, cur);
    }
    return map;
  }, [weekSessions]);

  const needSupportCount = useMemo(() => {
    let n = 0;
    for (const t of activeTenants) {
      const p = progressByTenant.get(t.id);
      if (!p || p.sessions < 1 || p.welfare < 2) n++;
    }
    return n;
  }, [activeTenants, progressByTenant]);

  const visibleTenants = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeTenants
      .filter((t) => {
        if (!q) return true;
        return (
          t.full_name.toLowerCase().includes(q) ||
          (t.address ?? "").toLowerCase().includes(q) ||
          (t.room_number ?? "").toLowerCase().includes(q)
        );
      })
      .sort((a, b) => a.full_name.localeCompare(b.full_name));
  }, [activeTenants, search]);

  async function captureGps(): Promise<string | null> {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) return null;
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(null), 2500);
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          clearTimeout(timer);
          resolve(`${pos.coords.latitude.toFixed(5)},${pos.coords.longitude.toFixed(5)}`);
        },
        () => {
          clearTimeout(timer);
          resolve(null);
        },
        { enableHighAccuracy: false, timeout: 2200, maximumAge: 60000 },
      );
    });
  }

  async function submitQuickLog(e: React.FormEvent) {
    e.preventDefault();
    if (!logTarget || !notes.trim()) return;
    setSaving(true);
    try {
      const gps = await captureGps();
      const stampIso = new Date().toISOString();

      let uploadedProofName: string | null = null;
      if (proofFile) {
        const fd = new FormData();
        fd.append("entity", "tenant");
        fd.append("id", logTarget.id);
        fd.append("kind", "document");
        fd.append("type", `Session Proof · ${stampIso.slice(0, 10)}`);
        fd.append("file", proofFile);
        const upRes = await fetch("/api/files/upload", { method: "POST", body: fd });
        if (!upRes.ok) {
          const ub = await upRes.json().catch(() => null);
          throw new Error(ub?.error ?? "Could not upload proof photo");
        }
        uploadedProofName = proofFile.name;
      }

      const isMissed = logTarget.kind === "missed";
      const stampParts = [
        `Time: ${stampIso}`,
        gps ? `GPS: ${gps}` : null,
        uploadedProofName ? `Photo: ${uploadedProofName}` : null,
      ].filter(Boolean);
      const baseNote = isMissed ? `[Missed: ${missedReason}] ${notes.trim()}` : notes.trim();
      const finalNotes = `${baseNote}\n\n[Audit Stamp · ${stampParts.join(" · ")}]`;

      const payload = {
        tenant_id: logTarget.id,
        session_type: "weekly",
        session_date: stampIso.slice(0, 10),
        kind: isMissed ? "wellbeing_check" : logTarget.kind,
        mode,
        attended: !isMissed,
        everything_ok: !isMissed,
        notes: finalNotes,
      };
      const res = await fetch("/api/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const b = await res.json().catch(() => null);
        throw new Error(b?.error ?? "Could not save log");
      }
      toast.ok(`Logged for ${logTarget.full_name}`);
      setLogTarget(null);
      setNotes("");
      setProofFile(null);
      await loadSessions();
    } catch (err) {
      toast.err(err instanceof Error ? err.message : "Could not save log");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ padding: "1.25rem 0", maxWidth: 820 }}>
      <h1 style={{ margin: 0 }}>{greeting()}{firstName ? `, ${firstName}` : ""}.</h1>

      <div style={{ marginTop: 12, marginBottom: 18 }}>
        <span
          className="tag"
          style={{
            background: needSupportCount > 0 ? "rgba(15,28,46,.08)" : "rgba(46,158,107,.12)",
            color: needSupportCount > 0 ? "var(--navy)" : "var(--live)",
            padding: "6px 12px",
            fontSize: 13,
          }}
        >
          <b>{needSupportCount}</b>&nbsp;{needSupportCount === 1 ? "tenant needs" : "tenants need"} support this week
        </span>
      </div>

      <div style={{ marginBottom: 12 }}>
        <input
          type="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search your tenants or room…"
          style={{
            width: "100%",
            minHeight: 44,
            padding: "9px 14px",
            borderRadius: 10,
            border: "1px solid var(--line)",
            background: "var(--surface)",
            fontSize: 14,
            boxSizing: "border-box",
          }}
        />
      </div>

      <section className="card">
        <div className="ch">
          <h3>Tenants to see</h3>
          <span className="muted" style={{ fontSize: 12 }}>Weekly: 1 session · 2 welfare checks</span>
        </div>

        {loading ? (
          <div className="li"><p className="muted">Loading your tenants…</p></div>
        ) : error ? (
          <div className="li"><div className="body"><b>Could not load tenants</b><p>{error}</p></div></div>
        ) : visibleTenants.length === 0 ? (
          <div className="li"><p className="muted">No active tenants match.</p></div>
        ) : (
          visibleTenants.map((t) => {
            const p = progressByTenant.get(t.id) ?? { sessions: 0, welfare: 0 };
            const sessionDone = p.sessions >= 1;
            const welfare1 = p.welfare >= 1;
            const welfare2 = p.welfare >= 2;
            const loc = [t.address, t.room_number ? `Room ${t.room_number}` : null].filter(Boolean).join(" · ") || "No room assigned";
            return (
              <div key={t.id} className="li" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: "50%",
                    background: "var(--cream)",
                    border: "1px solid var(--line)",
                    display: "grid",
                    placeItems: "center",
                    fontSize: 12,
                    fontWeight: 700,
                    color: "var(--navy)",
                    flex: "none",
                  }}
                >
                  {initials(t.full_name)}
                </span>

                <Link href={`/tenants/${t.id}`} className="body" style={{ flex: "1 1 180px", textDecoration: "none", color: "inherit" }}>
                  <b>{t.full_name}</b>
                  <p>{loc}</p>
                </Link>

                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  <div title="Support session this week" style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11.5, color: "var(--slate)" }}>
                    <span
                      style={{
                        width: 18,
                        height: 18,
                        borderRadius: 5,
                        border: `1.5px solid ${sessionDone ? "var(--live)" : "var(--line)"}`,
                        background: sessionDone ? "var(--live)" : "transparent",
                        color: "#fff",
                        display: "grid",
                        placeItems: "center",
                        fontSize: 11,
                        fontWeight: 700,
                      }}
                    >
                      {sessionDone ? "✓" : ""}
                    </span>
                    <span>Session</span>
                  </div>

                  <div title="Welfare checks this week (2 required)" style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11.5, color: "var(--slate)" }}>
                    {[welfare1, welfare2].map((done, idx) => (
                      <span
                        key={idx}
                        style={{
                          width: 18,
                          height: 18,
                          borderRadius: 5,
                          border: `1.5px solid ${done ? "var(--live)" : "var(--line)"}`,
                          background: done ? "var(--live)" : "transparent",
                          color: "#fff",
                          display: "grid",
                          placeItems: "center",
                          fontSize: 11,
                          fontWeight: 700,
                        }}
                      >
                        {done ? "✓" : ""}
                      </span>
                    ))}
                    <span>Welfare</span>
                  </div>

                  <button
                    type="button"
                    className="act"
                    onClick={() => {
                      setLogTarget({
                        id: t.id,
                        full_name: t.full_name,
                        kind: welfare2 ? "support_session" : "wellbeing_check",
                      });
                      setNotes("");
                    }}
                  >
                    + Log
                  </button>
                </div>
              </div>
            );
          })
        )}
      </section>

      {/* Floating "+" quick-action button (matches field mobile ergonomics) */}
      <div style={{ position: "fixed", right: 20, bottom: 78, zIndex: 55, display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 8 }}>
        {fabOpen && (
          <div style={{ display: "grid", gap: 8 }}>
            {(
              [
                ["support_session", "Support session"],
                ["wellbeing_check", "Welfare check"],
                ["missed", "Missed support session"],
              ] as const
            ).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => { setFabOpen(false); setPickKind(k); }}
                style={{
                  background: "var(--surface)",
                  color: k === "missed" ? "var(--brick)" : "var(--navy)",
                  border: "1px solid var(--line)",
                  borderRadius: 12,
                  padding: "10px 16px",
                  fontSize: 13.5,
                  fontWeight: 600,
                  cursor: "pointer",
                  boxShadow: "0 8px 24px rgba(15,28,46,.16)",
                  textAlign: "left",
                }}
              >
                {label}
              </button>
            ))}
            <Link
              href="/tenants"
              onClick={() => setFabOpen(false)}
              style={{
                background: "var(--surface)",
                color: "var(--navy)",
                border: "1px solid var(--line)",
                borderRadius: 12,
                padding: "10px 16px",
                fontSize: 13.5,
                fontWeight: 600,
                textDecoration: "none",
                boxShadow: "0 8px 24px rgba(15,28,46,.16)",
              }}
            >
              File or document
            </Link>
          </div>
        )}
        <button
          type="button"
          aria-label={fabOpen ? "Close quick log menu" : "Quick log"}
          onClick={() => setFabOpen((v) => !v)}
          style={{
            width: 52,
            height: 52,
            borderRadius: "50%",
            background: "var(--navy)",
            color: "#fff",
            border: "2px solid var(--amber)",
            fontSize: 24,
            fontWeight: 600,
            cursor: "pointer",
            display: "grid",
            placeItems: "center",
            boxShadow: "0 10px 26px rgba(15,28,46,.32)",
          }}
        >
          {fabOpen ? "×" : "+"}
        </button>
      </div>

      {/* "Who's the session with?" tenant picker */}
      {pickKind && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Choose a tenant"
          style={{ position: "fixed", inset: 0, background: "rgba(15,28,46,.45)", zIndex: 80, display: "grid", placeItems: "center", padding: 16 }}
          onClick={() => setPickKind(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ background: "var(--surface)", borderRadius: 16, padding: 20, width: "100%", maxWidth: 460, maxHeight: "80dvh", overflowY: "auto", boxShadow: "0 20px 50px rgba(15,28,46,.28)", display: "grid", gap: 10 }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16 }}>Who&apos;s the log for?</h3>
                <p className="muted" style={{ margin: "2px 0 0", fontSize: 12.5 }}>Choose a tenant to begin</p>
              </div>
              <button type="button" className="btn ghost sm" onClick={() => setPickKind(null)}>Close</button>
            </div>
            {visibleTenants.map((t) => {
              const p = progressByTenant.get(t.id);
              const noContact = !p || (p.sessions === 0 && p.welfare === 0);
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    const k = pickKind;
                    setPickKind(null);
                    setNotes("");
                    setLogTarget({ id: t.id, full_name: t.full_name, kind: k });
                  }}
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "center",
                    padding: "12px 14px",
                    borderRadius: 10,
                    border: "1px solid var(--line)",
                    background: "var(--cream)",
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  <div>
                    <b style={{ display: "block", fontSize: 14, color: "var(--navy)" }}>{t.full_name}</b>
                    <span style={{ fontSize: 12, color: noContact ? "var(--brick)" : "var(--slate)" }}>
                      {[t.address, t.room_number ? `Room ${t.room_number}` : null].filter(Boolean).join(" · ") || "No room"}
                      {noContact ? " · No contact this week" : ""}
                    </span>
                  </div>
                  <span style={{ color: "var(--slate)", fontSize: 16 }}>›</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {logTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Log contact for ${logTarget.full_name}`}
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(15,28,46,.45)",
            zIndex: 80,
            display: "grid",
            placeItems: "center",
            padding: 16,
          }}
          onClick={() => !saving && setLogTarget(null)}
        >
          <form
            onSubmit={submitQuickLog}
            onClick={(e) => e.stopPropagation()}
            style={{
              background: "var(--surface)",
              borderRadius: 16,
              padding: 20,
              width: "100%",
              maxWidth: 460,
              boxShadow: "0 20px 50px rgba(15,28,46,.28)",
              display: "grid",
              gap: 14,
            }}
          >
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div>
                <h3 style={{ margin: 0, fontSize: 16 }}>{logTarget.full_name}</h3>
                <p className="muted" style={{ margin: "2px 0 0", fontSize: 12.5 }}>Quick field log</p>
              </div>
              <button type="button" className="btn ghost sm" onClick={() => setLogTarget(null)} disabled={saving}>Close</button>
            </div>

            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              {(
                [
                  ["wellbeing_check", "Welfare check"],
                  ["support_session", "Support session"],
                  ["missed", "Missed contact"],
                ] as const
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  className={logTarget.kind === k ? "btn sm" : "btn ghost sm"}
                  onClick={() => setLogTarget({ ...logTarget, kind: k })}
                >
                  {label}
                </button>
              ))}
            </div>

            {logTarget.kind === "missed" && (
              <div style={{ display: "grid", gap: 6 }}>
                <span style={{ fontSize: 12.5, fontWeight: 600 }}>Why was it missed?</span>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                  {MISSED_REASONS.map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setMissedReason(r)}
                      style={{
                        padding: "9px 10px",
                        borderRadius: 10,
                        border: `1.5px solid ${missedReason === r ? "var(--navy)" : "var(--line)"}`,
                        background: missedReason === r ? "var(--navy)" : "var(--cream)",
                        color: missedReason === r ? "#fff" : "var(--ink)",
                        fontSize: 12.5,
                        fontWeight: 600,
                        cursor: "pointer",
                        textAlign: "left",
                      }}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <label style={{ display: "grid", gap: 6, fontSize: 12.5, fontWeight: 600 }}>
              How did contact happen?
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as typeof mode)}
                style={{ minHeight: 42, padding: "8px 10px", borderRadius: 10, border: "1px solid var(--line)", background: "var(--surface)", fontSize: 14 }}
              >
                <option value="in_person">In person</option>
                <option value="phone">Phone call</option>
                <option value="text">Text / WhatsApp</option>
                <option value="video">Video call</option>
              </select>
            </label>

            <label style={{ display: "grid", gap: 6, fontSize: 12.5, fontWeight: 600 }}>
              Notes
              <textarea
                required
                rows={4}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={
                  logTarget.kind === "missed"
                    ? "What attempts were made and next follow-up?"
                    : "What was discussed, tenant wellbeing, and actions agreed?"
                }
                style={{ padding: 10, borderRadius: 10, border: "1px solid var(--line)", fontSize: 14, fontFamily: "inherit", resize: "vertical" }}
              />
            </label>

            <label style={{ display: "grid", gap: 6, fontSize: 12.5, fontWeight: 600 }}>
              Photo proof (optional — room, house check, or activity)
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={(e) => setProofFile(e.target.files?.[0] ?? null)}
                style={{ fontSize: 13 }}
              />
              {proofFile && (
                <span className="muted" style={{ fontSize: 12 }}>
                  Attached: {proofFile.name} (stamped with time &amp; GPS on save)
                </span>
              )}
            </label>

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
              <Link href={`/tenants/${logTarget.id}?tab=sessions`} className="btn ghost sm">
                Full session form →
              </Link>
              <button type="submit" className="act" disabled={saving || !notes.trim()}>
                {saving ? "Saving…" : "Save log"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
