/**
 * New laws — the public-facing side of the regulation-watch agent (C35, 111).
 * The agent (apps/worker/src/agents/regulation-watch.ts) pulls UK government
 * feeds daily; this page shows the digest, newest first, and names how many
 * of your properties each item affects (and how many of those are still in
 * 'new' status — i.e. the manager hasn't dealt with them yet).
 */
"use client";

import { useCallback, useEffect, useState } from "react";

interface Item {
  id: string;
  external_id: string;
  title: string | null;
  published_on: string | null;
  url: string | null;
  summary: string | null;
  category: string | null;
  applies_to: string;
  confidence: string | null;
  created_at: string;
  properties_affected: number;
  properties_new: number;
}

function daysAgo(iso: string | null): string {
  if (!iso) return "—";
  const d = Math.floor((Date.now() - new Date(iso).getTime()) / 86400000);
  if (d < 1) return "today";
  if (d < 2) return "yesterday";
  if (d < 30) return `${d} days ago`;
  return new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

function scopeLabel(s: string): string {
  switch (s) {
    case "all":          return "All housing";
    case "hmo":          return "HMOs";
    case "supported":    return "Supported housing";
    case "private":      return "Private rented";
    default:             return "General";
  }
}

export default function NewLawsPage() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "needs_action">("all");

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/new-laws", { cache: "no-store" });
      if (!r.ok) throw new Error(`${r.status}`);
      const b = await r.json();
      setItems(b.items ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const shown = (items ?? []).filter((i) => filter === "all" ? true : i.properties_new > 0);

  return (
    <div className="mx-auto max-w-[1100px] px-5 py-6">
      <header className="mb-5 flex items-end justify-between gap-4 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-navy">New laws</h1>
          <p className="mt-1 text-sm text-slate">
            UK housing law changes picked up daily by the regulation-watch agent, newest first.
            Items show how many of your properties they affect.
          </p>
        </div>
        <div className="flex gap-2 items-center">
          <span className="text-xs font-bold uppercase tracking-wide text-slate">Show</span>
          <button
            onClick={() => setFilter("all")}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md border ${filter === "all" ? "bg-navy text-white border-navy" : "bg-surface border-line text-navy hover:bg-navy/[0.03]"}`}
          >All</button>
          <button
            onClick={() => setFilter("needs_action")}
            className={`px-3 py-1.5 text-xs font-semibold rounded-md border ${filter === "needs_action" ? "bg-navy text-white border-navy" : "bg-surface border-line text-navy hover:bg-navy/[0.03]"}`}
          >Needs action</button>
        </div>
      </header>

      {error && (
        <div className="mb-4 rounded-lg bg-red-50 text-red-900 px-3 py-2 text-sm">{error}</div>
      )}

      {items === null ? (
        <div className="text-sm text-slate">Loading…</div>
      ) : shown.length === 0 ? (
        <div className="rounded-xl border border-line bg-surface p-8 text-center">
          <p className="text-sm text-slate">
            {filter === "needs_action"
              ? "Nothing needs action right now. Switch to All to see the full feed."
              : "No regulation items yet. The regulation-watch agent populates this daily; check back tomorrow if the feed is still empty."}
          </p>
        </div>
      ) : (
        <div className="grid gap-3">
          {shown.map((it) => (
            <article key={it.id} className="rounded-xl border border-line bg-surface p-4">
              <div className="flex items-start justify-between gap-4 flex-wrap">
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-amber-deep">
                      {scopeLabel(it.applies_to)}
                    </span>
                    {it.category && <span className="text-[11px] text-slate">· {it.category}</span>}
                    <span className="text-[11px] text-slate">· {daysAgo(it.published_on ?? it.created_at)}</span>
                  </div>
                  <h2 className="text-[15px] font-bold text-navy leading-snug">
                    {it.url ? (
                      <a href={it.url} target="_blank" rel="noopener noreferrer" className="hover:underline">
                        {it.title ?? "Untitled regulation item"}
                      </a>
                    ) : (it.title ?? "Untitled regulation item")}
                  </h2>
                  {it.summary && <p className="mt-2 text-sm text-ink leading-relaxed">{it.summary}</p>}
                </div>
                <div className="flex flex-col items-end gap-1 shrink-0">
                  <span className={`inline-block rounded-full px-2.5 py-1 text-[11px] font-bold ${it.properties_new > 0 ? "bg-amber/20 text-amber-deep" : "bg-emerald-100 text-emerald-800"}`}>
                    {it.properties_affected === 0
                      ? "No properties affected"
                      : it.properties_new > 0
                        ? `${it.properties_new} of ${it.properties_affected} need action`
                        : `${it.properties_affected} properties · all handled`}
                  </span>
                  {it.confidence && Number(it.confidence) < 0.7 && (
                    <span className="text-[10px] text-slate italic">low confidence · check source</span>
                  )}
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
}
