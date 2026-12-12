/**
 * Paperwork → Trash — the admin-only safety net behind file soft-delete
 * (migration 077, commit 166).
 *
 * Any file that a manager or admin removed in the last 90 days is listed
 * here, with who took it out and when. One click on "Restore" undeletes
 * the row (unless a newer version has taken its slot — in that case the
 * server returns 409 and the message is shown inline so the admin can
 * resolve it).
 *
 * Admin-only on both sides of the wire: /api/files/trash returns 403 for
 * any other role, and this client-side guard just paints a "nothing to
 * see" state so a non-admin who guesses the URL doesn't see "Loading…"
 * forever. The server is authoritative; this is UX.
 */
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useAuth } from "../../../../contexts/AuthContext";
import { formatDateTime, formatShortDate } from "../../../../lib/format";

interface TrashItem {
  id: string;
  table: "entity_media" | "tenant_documents" | "property_documents" | "landlord_documents";
  kind: "photo" | "document";
  name: string;
  blobId: string | null;
  deletedAt: string;
  deletedByName: string | null;
  replacedByFileId: string | null;
  entityKind: "tenant" | "property" | "landlord" | "unit";
  entityId: string;
  entityName: string;
}

const KIND_LABEL: Record<TrashItem["table"], string> = {
  tenant_documents: "Tenant document",
  property_documents: "Property document",
  landlord_documents: "Landlord document",
  entity_media: "Photo",
};

function entityHref(x: TrashItem): string {
  if (x.entityKind === "tenant") return `/tenants/${x.entityId}`;
  if (x.entityKind === "landlord") return `/landlords/${x.entityId}`;
  return `/properties/${x.entityId}`;
}

export default function PaperworkTrashPage() {
  const { profile, loading } = useAuth();
  const [items, setItems] = useState<TrashItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isAdmin = profile?.role === "admin";

  const load = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const r = await fetch("/api/files/trash", { cache: "no-store" });
      if (!r.ok) {
        const b = await r.json().catch(() => null);
        setError(b?.error ?? `${r.status} ${r.statusText}`);
        return;
      }
      const body = (await r.json()) as { items: TrashItem[] };
      setItems(body.items);
      setError(null);
    } catch (e) {
      // H8 — a background refresh never blanks a populated list.
      if (!items) setError(e instanceof Error ? e.message : "Could not load trash");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);
  useEffect(() => {
    void load();
  }, [load]);

  async function restore(f: TrashItem) {
    setRestoringId(f.id);
    setNotice(null);
    setError(null);
    try {
      const r = await fetch(`/api/files/restore/${f.id}?table=${f.table}`, { method: "POST" });
      const b = await r.json().catch(() => null);
      if (!r.ok) {
        setError(b?.error ?? "Could not restore");
        return;
      }
      setNotice(`${f.name || "File"} restored.`);
      await load();
    } finally {
      setRestoringId(null);
    }
  }

  const grouped = useMemo(() => {
    if (!items) return null;
    return items.slice().sort((a, b) => b.deletedAt.localeCompare(a.deletedAt));
  }, [items]);

  if (loading) return <main className="pg"><p className="muted" style={{ padding: 24 }}>Loading…</p></main>;
  if (!isAdmin) {
    return (
      <main className="pg">
        <div className="card" style={{ margin: 18, padding: 20 }}>
          <h1 style={{ marginTop: 0, color: "var(--navy)" }}>Trash</h1>
          <p className="muted">The trash view is admin-only.</p>
          <Link className="btn ghost sm" href="/paperwork">Back to paperwork</Link>
        </div>
      </main>
    );
  }

  return (
    <main className="pg">
      <header style={{
        background: "var(--navy)",
        color: "#fff",
        padding: "22px 24px",
        borderRadius: 14,
        margin: "18px 18px 12px",
      }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 12, flexWrap: "wrap" }}>
          <div>
            <p style={{ margin: 0, fontSize: 11.5, letterSpacing: ".08em", textTransform: "uppercase", opacity: 0.7 }}>Paperwork</p>
            <h1 style={{ margin: "4px 0 0", fontSize: 28, fontWeight: 700 }}>Deleted files · 90-day trash</h1>
          </div>
          <Link className="btn ghost sm" href="/paperwork" style={{ color: "#fff", borderColor: "rgba(255,255,255,.25)" }}>Back to paperwork</Link>
        </div>
        <p style={{ margin: "10px 0 0", fontSize: 13.5, opacity: 0.8, maxWidth: 680 }}>
          Removed documents and photos stay here for 90 days before the retention sweep takes the bytes out for good.
          Restore puts the file back where it was taken from. Signed Reliance booklets, consent sheets and certificates recover from the same page.
        </p>
      </header>

      {notice && (
        <div className="card" style={{ margin: "0 18px 12px", padding: "12px 18px", borderLeft: "3px solid var(--amber)", background: "rgba(232,168,76,.08)" }}>
          <p style={{ margin: 0, color: "var(--navy)", fontSize: 14 }}>{notice}</p>
        </div>
      )}
      {error && (
        <div className="card" style={{ margin: "0 18px 12px", padding: "12px 18px", borderLeft: "3px solid var(--brick)" }}>
          <p style={{ margin: 0, color: "var(--brick)", fontSize: 14 }}>{error}</p>
        </div>
      )}

      <section className="card" style={{ margin: "0 18px 24px", padding: 0, overflow: "hidden" }}>
        {grouped === null ? (
          <p className="muted" style={{ padding: 24 }}>Loading…</p>
        ) : grouped.length === 0 ? (
          <div style={{ padding: "48px 24px", textAlign: "center" }}>
            <div style={{ fontSize: 42 }}>🗂️</div>
            <p style={{ margin: "10px 0 0", color: "var(--navy)", fontWeight: 600 }}>Nothing in the trash.</p>
            <p className="muted" style={{ margin: "4px 0 0", fontSize: 13 }}>Deleted files from the last 90 days will appear here.</p>
          </div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13.5 }}>
            <thead>
              <tr style={{ background: "var(--cream)", textAlign: "left", color: "var(--navy)" }}>
                <Th>Attached to</Th>
                <Th>File name</Th>
                <Th>Kind</Th>
                <Th>Deleted on</Th>
                <Th>Deleted by</Th>
                <Th>Replaced by</Th>
                <Th style={{ width: 120, textAlign: "right" }}>Restore</Th>
              </tr>
            </thead>
            <tbody>
              {grouped.map((f) => (
                <tr key={`${f.table}:${f.id}`} style={{ borderTop: "1px solid var(--line)" }}>
                  <Td>
                    <Link href={entityHref(f)} style={{ color: "var(--navy)", fontWeight: 600, textDecoration: "none" }}>
                      {f.entityName || "—"}
                    </Link>
                    <small className="muted" style={{ display: "block", fontSize: 11.5, textTransform: "capitalize" }}>{f.entityKind}</small>
                  </Td>
                  <Td><span style={{ color: "var(--navy)" }}>{f.name || "(untitled)"}</span></Td>
                  <Td><span className="muted">{KIND_LABEL[f.table]}</span></Td>
                  <Td>
                    <span data-mono style={{ fontFamily: "var(--font-jetbrains-mono), monospace", fontSize: 12.5, color: "var(--navy)" }} title={formatDateTime(f.deletedAt)}>
                      {formatShortDate(f.deletedAt)}
                    </span>
                  </Td>
                  <Td><span className="muted">{f.deletedByName ?? "—"}</span></Td>
                  <Td>
                    {f.replacedByFileId ? (
                      <span className="tag" style={{ background: "rgba(232,168,76,.14)", color: "var(--amber-deep)", fontSize: 11.5 }} title={f.replacedByFileId}>
                        Replaced
                      </span>
                    ) : (
                      <span className="muted" style={{ fontSize: 12 }}>—</span>
                    )}
                  </Td>
                  <Td style={{ textAlign: "right" }}>
                    <button
                      type="button"
                      onClick={() => void restore(f)}
                      disabled={restoringId === f.id}
                      style={{
                        background: "var(--amber)",
                        color: "var(--navy)",
                        border: "none",
                        borderRadius: 8,
                        padding: "7px 14px",
                        fontWeight: 600,
                        fontSize: 13,
                        cursor: restoringId === f.id ? "wait" : "pointer",
                        fontFamily: "inherit",
                      }}
                    >
                      {restoringId === f.id ? "Restoring…" : "Restore"}
                    </button>
                  </Td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </main>
  );
}

function Th({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <th style={{ padding: "12px 16px", fontWeight: 600, fontSize: 12, letterSpacing: ".04em", textTransform: "uppercase", ...style }}>
      {children}
    </th>
  );
}
function Td({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return <td style={{ padding: "12px 16px", verticalAlign: "top", ...style }}>{children}</td>;
}
