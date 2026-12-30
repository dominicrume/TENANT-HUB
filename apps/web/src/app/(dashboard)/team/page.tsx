"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";

type Period = "today" | "week" | "last_week" | "month" | "all";
type Tab = "performance" | "members";

interface MemberRow {
  id: string;
  fullName: string;
  email: string;
  role: string;
  createdAt: string;
  supportSessions: number;
  wellbeingChecks: number;
  missed: number;
  tenantsSeen: number;
  lastActiveAt: string | null;
}

const ROLE_LABEL: Record<string, string> = {
  admin: "Admin",
  manager: "Manager",
  support_worker: "Support Worker",
  contractor: "Maintenance",
};

function ago(iso: string | null): string {
  if (!iso) return "Never";
  const d = Date.now() - new Date(iso).getTime();
  const mins = Math.max(0, Math.round(d / 60000));
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.round(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.round(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short" });
}

function initials(name: string): string {
  return name.split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || "?";
}

export default function TeamPage() {
  const [tab, setTab] = useState<Tab>("performance");
  const [period, setPeriod] = useState<Period>("week");
  const [members, setMembers] = useState<MemberRow[] | null>(null);
  const [totalTenants, setTotalTenants] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async (p: Period) => {
    try {
      const res = await fetch(`/api/team/performance?period=${p}`, { cache: "no-store" });
      if (!res.ok) {
        const b = await res.json().catch(() => null);
        throw new Error(b?.error ?? "Unable to load team");
      }
      const j = await res.json();
      setMembers(j.members ?? []);
      setTotalTenants(j.totalActiveTenants ?? 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load team");
    }
  }, []);

  useEffect(() => {
    void load(period);
  }, [load, period]);

  const supportWorkers = (members ?? []).filter((m) => m.role === "support_worker");
  const admins = (members ?? []).filter((m) => m.role === "admin" || m.role === "manager");
  const contractors = (members ?? []).filter((m) => m.role === "contractor");

  return (
    <div style={{ padding: "1.75rem", maxWidth: 980 }}>
      <div className="ch" style={{ padding: 0, marginBottom: 14, border: "none", display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center" }}>
        <div>
          <h1 style={{ margin: 0 }}>Team</h1>
          <p className="sub" style={{ marginTop: 4 }}>
            {members ? `${members.length} team members` : "Loading team…"} · Track support worker activity and manage roles.
          </p>
        </div>
        <Link href="/settings#users" className="act" style={{ marginLeft: "auto" }}>
          + Add / manage team
        </Link>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16, alignItems: "center" }}>
        <button type="button" className={tab === "performance" ? "btn sm" : "btn ghost sm"} onClick={() => setTab("performance")}>
          Performance
        </button>
        <button type="button" className={tab === "members" ? "btn sm" : "btn ghost sm"} onClick={() => setTab("members")}>
          Members ({members?.length ?? 0})
        </button>

        {tab === "performance" && (
          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value as Period)}
            className="btn ghost sm"
            style={{ marginLeft: "auto", cursor: "pointer" }}
            aria-label="Performance timeframe"
          >
            <option value="today">Today</option>
            <option value="week">This Week</option>
            <option value="last_week">Last Week</option>
            <option value="month">This Month</option>
            <option value="all">All Time</option>
          </select>
        )}
      </div>

      {error ? (
        <section className="card"><div className="li"><div className="body"><b>Could not load team</b><p>{error}</p></div></div></section>
      ) : members === null ? (
        <section className="card"><div className="li"><p className="muted">Loading…</p></div></section>
      ) : tab === "performance" ? (
        <section className="card">
          <div className="ch">
            <h3>Staff Performance</h3>
            <span className="muted" style={{ fontSize: 12 }}>Support sessions, wellbeing checks &amp; missed contacts</span>
          </div>
          {(supportWorkers.length > 0 ? supportWorkers : members).length === 0 ? (
            <div className="li"><div className="body"><b>No staff found</b><p>Invite support workers from Settings → Users.</p></div></div>
          ) : (
            (supportWorkers.length > 0 ? supportWorkers : members).map((m) => {
              const pct = totalTenants > 0 ? Math.min(100, Math.round((m.tenantsSeen / totalTenants) * 100)) : 0;
              return (
                <div key={m.id} className="li" style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 14 }}>
                  <span className="avatar" aria-hidden="true" style={{ width: 36, height: 36, borderRadius: "50%", background: "var(--cream)", border: "1px solid var(--line)", display: "grid", placeItems: "center", fontWeight: 700, fontSize: 12, color: "var(--navy)" }}>
                    {initials(m.fullName)}
                  </span>
                  <div className="body" style={{ flex: "1 1 200px" }}>
                    <b>{m.fullName}</b>
                    <p>Last active: {ago(m.lastActiveAt)} · {ROLE_LABEL[m.role] ?? m.role}</p>
                  </div>

                  <div style={{ flex: "1 1 180px", minWidth: 160 }}>
                    <div style={{ fontSize: 12, color: "var(--slate)", marginBottom: 4 }}>
                      <b>{m.tenantsSeen}</b> {totalTenants > 0 ? `of ${totalTenants} tenants seen` : "tenants seen"}
                    </div>
                    <div style={{ height: 6, borderRadius: 99, background: "var(--line)", overflow: "hidden" }}>
                      <div style={{ height: "100%", width: `${pct}%`, background: "var(--live)" }} />
                    </div>
                  </div>

                  <div style={{ display: "flex", gap: 18, marginLeft: "auto", fontSize: 12.5, textAlign: "right" }}>
                    <div>
                      <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--slate)", textTransform: "uppercase" }}>Sessions</div>
                      <b>{m.supportSessions}</b>
                    </div>
                    <div>
                      <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--slate)", textTransform: "uppercase" }}>Welfare</div>
                      <b>{m.wellbeingChecks}</b>
                    </div>
                    <div>
                      <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--slate)", textTransform: "uppercase" }}>Missed</div>
                      <b style={{ color: m.missed > 0 ? "var(--brick)" : "inherit" }}>{m.missed}</b>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </section>
      ) : (
        <div style={{ display: "grid", gap: 16 }}>
          <MemberGroup title={`Admins & Managers (${admins.length})`} items={admins} />
          <MemberGroup title={`Support Workers (${supportWorkers.length})`} items={supportWorkers} />
          {contractors.length > 0 && <MemberGroup title={`Maintenance / Contractors (${contractors.length})`} items={contractors} />}
        </div>
      )}
    </div>
  );
}

function MemberGroup({ title, items }: { title: string; items: MemberRow[] }) {
  return (
    <section className="card">
      <div className="ch"><h3>{title}</h3></div>
      {items.length === 0 ? (
        <div className="li"><p className="muted">None assigned yet.</p></div>
      ) : (
        items.map((m) => (
          <div key={m.id} className="li" style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <span className="avatar" aria-hidden="true" style={{ width: 34, height: 34, borderRadius: "50%", background: "var(--cream)", border: "1px solid var(--line)", display: "grid", placeItems: "center", fontWeight: 700, fontSize: 12, color: "var(--navy)" }}>
              {initials(m.fullName)}
            </span>
            <div className="body">
              <b>{m.fullName}</b>
              <p>{m.email}</p>
            </div>
            <span className="tag" style={{ marginLeft: "auto", background: "var(--cream)", color: "var(--navy)" }}>
              {ROLE_LABEL[m.role] ?? m.role}
            </span>
          </div>
        ))
      )}
    </section>
  );
}
