"use client";

import { useCallback, useEffect, useState } from "react";
import type { DocChainVerifyResponse } from "@tenant-hub/validation";

/**
 * DocChainPanel — H4 / migration 078. Shows whether this tenant's
 * signed-document hash chain still verifies, and lets staff expand a
 * table of per-link detail. Lives inside the Sign-up pack tab (that's
 * where signed documents live in the IA) but is self-contained so it can
 * be dropped into any Intake / Documents surface.
 *
 * The panel never blanks on refresh (H8): it keeps the last snapshot
 * while re-verifying in the background, and only replaces it on success.
 */
export function DocChainPanel({ tenantId }: { tenantId: string }) {
  const [data, setData] = useState<DocChainVerifyResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch(`/api/tenants/${tenantId}/doc-chain`, { cache: "no-store" });
      if (!r.ok) {
        // Soft-fail: the panel just doesn't appear. Don't bother the user
        // with an unrelated-looking error banner on the Sign-up pack.
        setError(r.status === 404 ? "not_found" : `status_${r.status}`);
        setLoading(false);
        return;
      }
      const body = (await r.json()) as DocChainVerifyResponse;
      setData(body);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "load_failed");
    } finally {
      setLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    void load();
  }, [load]);

  // No chain yet? Hide the panel — nothing to show the user, no value in
  // "0 signed documents on file".
  if (!loading && (!data || data.entries.length === 0)) return null;
  if (error && !data) return null;

  const valid = Boolean(data?.valid);
  const brokenAt = data?.brokenAt ?? null;
  const count = data?.entries.length ?? 0;

  const borderColor = valid ? "#1E7F4F" : "var(--amber)";
  const chipBg = valid ? "rgba(30,127,79,.14)" : "rgba(232,168,76,.18)";
  const chipFg = valid ? "#1E7F4F" : "#8A5A00";

  return (
    <section
      style={{
        marginTop: 18,
        marginBottom: 14,
        padding: "14px 16px",
        borderRadius: 10,
        border: `1px solid ${borderColor}`,
        background: "var(--surface)",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <span
          style={{
            textTransform: "uppercase",
            letterSpacing: 1,
            fontSize: 10.5,
            fontWeight: 700,
            color: "var(--navy)",
          }}
        >
          Document integrity chain
        </span>
        <span
          style={{
            padding: "3px 10px",
            borderRadius: 999,
            background: chipBg,
            color: chipFg,
            fontSize: 12,
            fontWeight: 600,
          }}
        >
          {valid
            ? `✓ Chain valid — ${count} signed document${count === 1 ? "" : "s"}`
            : `⚠ Chain broken at seq ${brokenAt ?? "?"}`}
        </span>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          style={{
            marginLeft: "auto",
            padding: "4px 10px",
            borderRadius: 7,
            border: "1px solid var(--line)",
            background: "transparent",
            color: "var(--navy)",
            fontSize: 12,
            cursor: "pointer",
          }}
        >
          {open ? "Hide detail" : "Show detail"}
        </button>
      </div>
      {!valid && (
        <p style={{ margin: "8px 0 0", fontSize: 12.5, color: "#8A5A00" }}>
          A signed document&apos;s bytes don&apos;t match the recorded hash. Open the detail to see which link breaks the chain.
        </p>
      )}
      {open && data && (
        <div style={{ marginTop: 12, overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
            <thead>
              <tr style={{ textAlign: "left", color: "var(--navy)", borderBottom: "1px solid var(--line)" }}>
                <th style={th}>Seq</th>
                <th style={th}>File kind</th>
                <th style={th}>Uploaded</th>
                <th style={th}>chain_hash</th>
              </tr>
            </thead>
            <tbody>
              {data.entries.map((e) => {
                const broken = brokenAt !== null && e.sequence >= brokenAt;
                return (
                  <tr key={e.id} style={{ borderBottom: "1px solid var(--line)" }}>
                    <td style={td}>{e.sequence}</td>
                    <td style={td}>{e.file_kind}</td>
                    <td style={td}>{new Date(e.created_at).toLocaleDateString("en-GB", { year: "numeric", month: "short", day: "numeric" })}</td>
                    <td style={{ ...td, fontFamily: "'JetBrains Mono', monospace", color: broken ? "#8A5A00" : "var(--navy)" }}>
                      {truncate(e.chain_hash)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function truncate(h: string): string {
  if (!h || h.length <= 14) return h;
  return `${h.slice(0, 6)}…${h.slice(-6)}`;
}

const th: React.CSSProperties = { padding: "6px 10px", fontWeight: 600, fontSize: 11.5, textTransform: "uppercase", letterSpacing: 0.4 };
const td: React.CSSProperties = { padding: "6px 10px" };
