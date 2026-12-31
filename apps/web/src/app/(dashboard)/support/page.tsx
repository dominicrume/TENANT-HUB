"use client";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { formatDateTime } from "../../../lib/format";
import { useAuth } from "../../../contexts/AuthContext";

interface Req {
  id: string;
  from_name: string;
  kind: string;
  subject: string;
  body: string;
  status: string;
  emailed: boolean;
  created_at: string;
}

const KINDS = [
  { key: "problem",  label: "Something's not working",  hint: "A broken button, a save that didn't save, or a photo that won't upload." },
  { key: "question", label: "How do I…?",               hint: "You know what you need; you just can't see how to do it." },
  { key: "idea",     label: "An idea",                  hint: "Something that would make your team's working day faster." },
  { key: "urgent",   label: "Urgent — people are stuck", hint: "Staff or tenants are blocked right now. We prioritise this first." },
];

const HELP: Array<{ q: string; a: string; href: string; managerOnly?: boolean }> = [
  { q: "Add a support worker, contractor, or tenant", a: "Settings → Users (or Team → + Add / manage team). Only admins and managers can create accounts.", href: "/settings#users", managerOnly: true },
  { q: "Review support worker note quality (Notes QA)", a: "Open Notes QA to see Red/Amber/Green scored notes and missed contacts.", href: "/notes", managerOnly: true },
  { q: "Log a support session or welfare check with photo proof", a: "Open Dashboard (Support Worker) or a tenant's Sessions tab and tap + Log.", href: "/dashboard" },
  { q: "Add a property and its rooms", a: "Properties → Add property (postcode lookup). Open it → Add room.", href: "/properties", managerOnly: true },
  { q: "Put a tenant in a room", a: "Open the property → Add tenancy on the room, or click + New tenant at the top.", href: "/intake/new" },
  { q: "Ask a landlord for a missing or expired document", a: "Open the property → Documents → Request from landlord for a one-time upload link.", href: "/properties", managerOnly: true },
  { q: "Share a file securely with the council or outside", a: "Open any photo or document → Share link. Expiring links can be withdrawn anytime in Files.", href: "/files" },
  { q: "See every change in the audit trail", a: "What the system did — immutable, hash-chained record of every action.", href: "/audit", managerOnly: true },
];

export default function SupportPage() {
  const { profile } = useAuth();
  const [kind, setKind] = useState("problem");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [helpQuery, setHelpQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<{ emailed: boolean } | null>(null);
  const [past, setPast] = useState<Req[]>([]);
  const [health, setHealth] = useState<{ status: string; worker: string } | null>(null);
  const subjectRef = useRef<HTMLInputElement | null>(null);

  function load() {
    fetch("/api/support")
      .then((r) => (r.ok ? r.json() : []))
      .then((d) => setPast(Array.isArray(d) ? d : []))
      .catch(() => {});
  }

  useEffect(() => {
    load();
    fetch("/api/health").then((r) => r.json()).then(setHealth).catch(() => {});
  }, []);

  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setSent(null);
    try {
      const r = await fetch("/api/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind,
          subject,
          body,
          pageUrl: document.referrer || window.location.href,
        }),
      });
      const b = await r.json().catch(() => null);
      if (!r.ok) {
        setError(b?.error ?? "Could not send");
        return;
      }
      setSent({ emailed: Boolean(b?.emailed) });
      setSubject("");
      setBody("");
      load();
    } catch {
      setError("Could not reach the server.");
    } finally {
      setBusy(false);
    }
  }

  const isManager = profile?.role === "admin" || profile?.role === "manager";
  const chosen = KINDS.find((k) => k.key === kind) ?? KINDS[0]!;
  const live = health?.status === "ok" && health?.worker === "ok";
  const openCount = past.filter((p) => p.status === "open").length;

  const visibleHelp = useMemo(() => {
    const q = helpQuery.trim().toLowerCase();
    return HELP
      .filter((h) => !h.managerOnly || isManager)
      .filter((h) => !q || h.q.toLowerCase().includes(q) || h.a.toLowerCase().includes(q));
  }, [helpQuery, isManager]);

  return (
    <div style={{ padding: "1.75rem", maxWidth: 1080 }}>
      {/* Header + SLA strip */}
      <div
        style={{
          display: "flex",
          alignItems: "flex-start",
          justifyContent: "space-between",
          gap: 16,
          flexWrap: "wrap",
          marginBottom: 18,
        }}
      >
        <div style={{ flex: "1 1 320px" }}>
          <h1 style={{ margin: 0 }}>Help Desk</h1>
          <p className="sub" style={{ margin: "4px 0 0" }}>
            Direct line to engineering &amp; operations — replies go straight to{" "}
            <b>{profile?.email ?? "your email"}</b>.
          </p>
        </div>

        <div
          style={{
            background: "var(--surface)",
            border: "1.5px solid var(--line)",
            borderRadius: 12,
            padding: "12px 16px",
            display: "grid",
            gap: 4,
            minWidth: 280,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13.5, fontWeight: 700, color: live ? "var(--live-ink, #16653E)" : "var(--amber-deep)" }}>
            <span
              aria-hidden="true"
              style={{
                width: 9,
                height: 9,
                borderRadius: "50%",
                background: live ? "var(--live)" : "var(--amber-deep)",
              }}
            />
            {live ? "System live · Urgent reply within 1h" : "Checking system status…"}
          </div>
          <span style={{ fontSize: 13, fontWeight: 500, color: "var(--ink)" }}>
            Standard requests: same working day (Mon–Fri 09:00–18:00)
          </span>
        </div>
      </div>

      {/* Main 2-column grid */}
      <div className="sup-grid">
        {/* Composer */}
        <section className="card sup-form">
          <div className="ch">
            <h3>Send a message</h3>
            <span className="muted" style={{ fontSize: 12 }}>Auto-attaches your context</span>
          </div>
          <form onSubmit={send} className="li" style={{ display: "grid", gap: 14 }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 8 }} role="radiogroup" aria-label="Message type">
              {KINDS.map((k) => {
                const active = kind === k.key;
                const isUrgent = k.key === "urgent";
                return (
                  <button
                    key={k.key}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setKind(k.key)}
                    style={{
                      padding: "10px 12px",
                      borderRadius: 10,
                      border: `1.5px solid ${active ? (isUrgent ? "var(--brick)" : "var(--navy)") : "var(--line)"}`,
                      background: active ? (isUrgent ? "rgba(178,74,49,.09)" : "var(--navy)") : "var(--cream)",
                      color: active ? (isUrgent ? "var(--brick)" : "#fff") : "var(--navy)",
                      fontSize: 13,
                      fontWeight: 600,
                      cursor: "pointer",
                      textAlign: "left",
                    }}
                  >
                    {k.label}
                  </button>
                );
              })}
            </div>

            <p className="muted" style={{ margin: "-4px 0 0", fontSize: 12.5 }}>{chosen.hint}</p>

            <div
              style={{
                background: "var(--cream)",
                border: "1px solid var(--line)",
                borderRadius: 9,
                padding: "8px 12px",
                fontSize: 12,
                color: "var(--slate)",
              }}
            >
              Context attached: <b>{profile?.org_name ?? "Organisation"}</b> · <b>{profile?.role ?? "staff"}</b> · <b>{profile?.full_name ?? "User"}</b>
            </div>

            <label style={{ display: "grid", gap: 6 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>Subject</span>
              <input
                ref={subjectRef}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                required
                placeholder={
                  kind === "problem"
                    ? "e.g. Photo proof won't save on Room 3"
                    : kind === "question"
                      ? "e.g. How do I assign a support worker to a tenant?"
                      : kind === "urgent"
                        ? "e.g. Staff cannot sign in this morning"
                        : "e.g. One-tap HB doc pack dispatch"
                }
                style={inp}
              />
            </label>

            <label style={{ display: "grid", gap: 6 }}>
              <span style={{ fontSize: 12.5, fontWeight: 600 }}>Details</span>
              <textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                required
                rows={5}
                placeholder="What happened, what you expected, and any tenant or property name."
                style={{ ...inp, resize: "vertical" }}
              />
            </label>

            {error && <p className="form-error" style={{ margin: 0 }}>{error}</p>}
            {sent && (
              <p className="flash" style={{ margin: 0 }}>
                {sent.emailed
                  ? "Sent and emailed to the team — tracked below."
                  : "Logged below (email delivery is not configured on this environment)."}
              </p>
            )}

            <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
              <button
                type="submit"
                className="act"
                disabled={busy || !subject.trim() || !body.trim()}
                style={kind === "urgent" ? { background: "var(--brick)", color: "#fff" } : undefined}
              >
                {busy ? "Sending…" : kind === "urgent" ? "Send urgent request" : "Send message"}
              </button>
            </div>
          </form>
        </section>

        {/* Quick Answers */}
        <section className="card sup-help">
          <div className="ch">
            <h3>Quick answers</h3>
            <span className="muted" style={{ fontSize: 12 }}>1-click jump</span>
          </div>
          <div className="li" style={{ padding: "10px 14px" }}>
            <input
              type="search"
              value={helpQuery}
              onChange={(e) => setHelpQuery(e.target.value)}
              placeholder="Search help topics…"
              style={{ ...inp, minHeight: 38, padding: "6px 10px", fontSize: 13 }}
            />
          </div>
          {visibleHelp.length === 0 ? (
            <div className="li"><p className="muted">No matching help topic — send us a message on the left.</p></div>
          ) : (
            visibleHelp.map((h) => (
              <Link key={h.q} href={h.href} className="li row">
                <div className="body">
                  <b>{h.q}</b>
                  <p>{h.a}</p>
                </div>
                <span className="chev">›</span>
              </Link>
            ))
          )}
        </section>
      </div>

      {/* Past Requests */}
      <section className="card" style={{ marginTop: 18 }}>
        <div className="ch">
          <h3>Your support requests</h3>
          <span className="muted" style={{ fontSize: 12 }}>
            {past.length === 0 ? "None yet" : `${past.length} total · ${openCount} open`}
          </span>
        </div>
        {past.length === 0 ? (
          <div className="li">
            <p className="muted">No requests sent from this account yet.</p>
          </div>
        ) : (
          past.map((r) => (
            <div className="li" key={r.id} style={{ alignItems: "flex-start" }}>
              <div className="body">
                <b>{r.subject}</b>
                <p style={{ whiteSpace: "pre-wrap", marginTop: 4 }}>{r.body}</p>
                <p className="muted" style={{ marginTop: 6 }}>
                  {r.from_name} · {formatDateTime(r.created_at)}
                  {r.emailed ? " · Emailed" : ""}
                </p>
              </div>
              <span
                className="tag"
                style={
                  r.status === "open"
                    ? { background: "rgba(232,168,76,.16)", color: "var(--amber-deep)", marginLeft: "auto" }
                    : { background: "rgba(46,158,107,.12)", color: "var(--live)", marginLeft: "auto" }
                }
              >
                {r.status}
              </span>
            </div>
          ))
        )}
      </section>
    </div>
  );
}

const inp: React.CSSProperties = {
  width: "100%",
  minHeight: 44,
  padding: "10px 12px",
  borderRadius: 10,
  border: "1px solid var(--line)",
  fontSize: 14,
  fontFamily: "inherit",
  background: "var(--surface)",
  boxSizing: "border-box",
};
