"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";

type Quality = "red" | "amber" | "green";
type Tab = "review" | "all" | "missed";
type SortMode = "red_first" | "newest";

interface NoteItem {
  id: string;
  tenantId: string;
  tenantName: string;
  location: string | null;
  sessionDate: string;
  kind: string;
  sessionType: string | null;
  mode: string | null;
  attended: boolean | null;
  everythingOk: boolean | null;
  durationMinutes: number | null;
  notes: string;
  recordedBy: string;
  createdAt: string;
  areaNotesCount: number;
  quality: Quality;
  wordCount: number;
  reasons: string[];
}

interface Summary {
  total: number;
  red: number;
  amber: number;
  green: number;
  missed: number;
}

const QUALITY_STYLE: Record<Quality, { label: string; bg: string; color: string }> = {
  red:   { label: "Red",   bg: "rgba(178,74,49,.12)",  color: "var(--brick)" },
  amber: { label: "Amber", bg: "rgba(232,168,76,.18)", color: "var(--amber-deep)" },
  green: { label: "Green", bg: "rgba(46,158,107,.12)", color: "var(--live)" },
};

const QUALITY_RANK: Record<Quality, number> = { red: 0, amber: 1, green: 2 };

function fmtDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
}

export default function NotesQaPage() {
  const [notes, setNotes] = useState<NoteItem[] | null>(null);
  const [summary, setSummary] = useState<Summary>({ total: 0, red: 0, amber: 0, green: 0, missed: 0 });
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("review");
  const [sort, setSort] = useState<SortMode>("red_first");
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/notes", { cache: "no-store" });
      if (!res.ok) {
        const b = await res.json().catch(() => null);
        throw new Error(b?.error ?? "Unable to load notes");
      }
      const j = await res.json();
      setNotes(j.notes ?? []);
      setSummary(j.summary ?? { total: 0, red: 0, amber: 0, green: 0, missed: 0 });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Unable to load notes");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const filtered = useMemo(() => {
    if (!notes) return [];
    const q = search.trim().toLowerCase();
    return notes
      .filter((n) => {
        if (tab === "review") return n.quality !== "green";
        if (tab === "missed") return n.attended === false;
        return true;
      })
      .filter((n) => {
        if (!q) return true;
        return (
          n.tenantName.toLowerCase().includes(q) ||
          n.recordedBy.toLowerCase().includes(q) ||
          (n.location ?? "").toLowerCase().includes(q) ||
          n.notes.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (sort === "red_first") {
          const diff = QUALITY_RANK[a.quality] - QUALITY_RANK[b.quality];
          if (diff !== 0) return diff;
        }
        return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
      });
  }, [notes, tab, search, sort]);

  const reviewCount = summary.red + summary.amber;

  return (
    <div style={{ padding: "1.75rem", maxWidth: 980 }}>
      <div className="ch" style={{ padding: 0, marginBottom: 6, border: "none" }}>
        <div>
          <h1 style={{ margin: 0 }}>Notes QA</h1>
          <p className="sub" style={{ marginTop: 4 }}>
            Review support notes submitted by your team — thin Housing Benefit evidence is flagged automatically.
          </p>
        </div>
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 16, alignItems: "center" }}>
        <button type="button" className={tab === "review" ? "btn sm" : "btn ghost sm"} onClick={() => setTab("review")}>
          Needs attention ({reviewCount})
        </button>
        <button type="button" className={tab === "all" ? "btn sm" : "btn ghost sm"} onClick={() => setTab("all")}>
          All notes ({summary.total})
        </button>
        <button type="button" className={tab === "missed" ? "btn sm" : "btn ghost sm"} onClick={() => setTab("missed")}>
          Missed ({summary.missed})
        </button>

        <div style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap" }}>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search tenant, worker, or text…"
            style={{
              minHeight: 38,
              padding: "6px 12px",
              borderRadius: 9,
              border: "1px solid var(--line)",
              background: "var(--surface)",
              fontSize: 13.5,
              minWidth: 210,
            }}
          />
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as SortMode)}
            className="btn ghost sm"
            style={{ cursor: "pointer" }}
            aria-label="Sort notes"
          >
            <option value="red_first">Sort: Red first</option>
            <option value="newest">Sort: Newest first</option>
          </select>
        </div>
      </div>

      <section className="card">
        {error ? (
          <div className="li"><div className="body"><b>Could not load notes</b><p>{error}</p></div></div>
        ) : notes === null ? (
          <div className="li"><p className="muted">Loading notes…</p></div>
        ) : filtered.length === 0 ? (
          <div className="li">
            <div className="body">
              <b>{tab === "review" ? "All caught up" : "No notes match this filter"}</b>
              <p>{tab === "review" ? "Every recent support note meets the detail & coverage standard." : "Try clearing your search or switching tabs."}</p>
            </div>
          </div>
        ) : (
          filtered.map((n) => {
            const q = QUALITY_STYLE[n.quality];
            const open = expandedId === n.id;
            return (
              <div key={n.id} className="li" style={{ flexDirection: "column", alignItems: "stretch", gap: 10 }}>
                <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
                  <div className="body" style={{ flex: "1 1 240px" }}>
                    <b>
                      {n.tenantName}
                      {n.location ? <span style={{ fontWeight: 400, color: "var(--slate)" }}> at {n.location}</span> : null}
                    </b>
                    <p>
                      {fmtDate(n.sessionDate || n.createdAt)} · Recorded by <b>{n.recordedBy}</b>
                      {n.kind === "wellbeing_check" ? " · Wellbeing check" : " · Support session"}
                      {n.mode ? ` · ${n.mode.replace("_", " ")}` : ""}
                    </p>
                  </div>

                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginLeft: "auto" }}>
                    <span className="tag" style={{ background: q.bg, color: q.color }}>
                      {q.label} · {n.wordCount}w
                    </span>
                    <button
                      type="button"
                      className="btn ghost sm"
                      onClick={() => setExpandedId(open ? null : n.id)}
                    >
                      {open ? "Close" : "Inspect"}
                    </button>
                    <Link href={`/tenants/${n.tenantId}?tab=sessions`} className="act ghost">
                      Open tenant →
                    </Link>
                  </div>
                </div>

                {open && (
                  <div
                    style={{
                      background: "var(--cream)",
                      border: "1px solid var(--line)",
                      borderRadius: 10,
                      padding: 14,
                      display: "grid",
                      gap: 10,
                    }}
                  >
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                      <strong style={{ fontSize: 12.5, color: "var(--navy)" }}>Quality checks:</strong>
                      {n.reasons.map((r) => (
                        <span
                          key={r}
                          className="tag"
                          style={{
                            background: n.quality === "green" ? "rgba(46,158,107,.12)" : "rgba(178,74,49,.10)",
                            color: n.quality === "green" ? "var(--live)" : "var(--brick)",
                          }}
                        >
                          {r}
                        </span>
                      ))}
                      <span className="muted" style={{ fontSize: 12, marginLeft: "auto" }}>
                        {n.areaNotesCount} plan {n.areaNotesCount === 1 ? "area" : "areas"} linked
                        {n.durationMinutes ? ` · ${n.durationMinutes} min` : ""}
                      </span>
                    </div>
                    <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6, whiteSpace: "pre-wrap", color: "var(--ink)" }}>
                      {n.notes || "No written note recorded."}
                    </p>
                  </div>
                )}
              </div>
            );
          })
        )}
      </section>
    </div>
  );
}
