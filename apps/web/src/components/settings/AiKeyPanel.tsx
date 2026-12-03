"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";

/**
 * Settings → AI → Your API key (113 / C53). Set / replace / remove the AI
 * provider + key this account uses for its own AI calls (writing assistant,
 * triage, question generation). Falls back to the platform default when not
 * set. The key never comes back from the server; we only ever show "ends
 * in …a9f3" so staff can prove the right key is on file.
 */
interface Summary { provider: "openai" | "anthropic" | "gemini"; suffix: string; createdAt: string; updatedAt: string }

const PROVIDERS: Array<{ value: Summary["provider"]; label: string; where: string; paste: string }> = [
  { value: "anthropic", label: "Claude (Anthropic)", where: "console.anthropic.com → Settings → API keys", paste: "sk-ant-api03-…" },
  { value: "openai",    label: "ChatGPT (OpenAI)",   where: "platform.openai.com → Settings → API keys", paste: "sk-proj-… or sk-…" },
  { value: "gemini",    label: "Gemini (Google)",    where: "aistudio.google.com → Get API key",         paste: "AIza… or similar" },
];

const inp: React.CSSProperties = { width: "100%", minHeight: 44, padding: "9px 11px", borderRadius: 8, border: "1px solid #EDE8E1", fontFamily: "'Sora',sans-serif", fontSize: 14, boxSizing: "border-box" };

export function AiKeyPanel() {
  const [current, setCurrent] = useState<Summary | null>(null);
  const [provider, setProvider] = useState<Summary["provider"]>("anthropic");
  const [apiKey, setApiKey] = useState("");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/me/ai-key", { cache: "no-store" });
      if (!r.ok) return;
      setCurrent(await r.json());
    } catch { /* non-fatal */ }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setOk(null);
    try {
      const r = await fetch("/api/me/ai-key", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider, apiKey: apiKey.trim(), probe: true }),
      });
      const b = await r.json().catch(() => null);
      if (!r.ok) { setError(b?.error ?? "Could not save."); return; }
      setOk("Saved. The key passed a live check.");
      setApiKey("");
      await load();
    } catch { setError("Could not reach the server."); }
    finally { setBusy(false); }
  }

  async function remove() {
    if (!window.confirm("Remove your key? AI calls will fall back to the platform default.")) return;
    setBusy(true); setError(null); setOk(null);
    try {
      const r = await fetch("/api/me/ai-key", { method: "DELETE" });
      if (!r.ok) { const b = await r.json().catch(() => null); setError(b?.error ?? "Could not remove."); return; }
      setCurrent(null);
      setOk("Removed. You're back on the platform default.");
    } finally { setBusy(false); }
  }

  const pick = PROVIDERS.find((p) => p.value === provider)!;

  return (
    <section className="card" style={{ marginBottom: 18 }}>
      <div className="ch"><h3>Your AI key</h3></div>
      <div className="li" style={{ display: "grid", gap: 14 }}>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>
          Bring your own API key so AI usage lands on your own account with your own billing. Leave this blank to use the platform default. Keys are encrypted at rest; this app never shows you the key again once saved.
        </p>

        {current ? (
          <div style={{ padding: "10px 12px", borderRadius: 10, background: "rgba(46,158,107,.08)", border: "1px solid rgba(46,158,107,.3)", display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "#1E7F4F" }}>
                On file: {PROVIDERS.find((p) => p.value === current.provider)?.label ?? current.provider}
              </div>
              <div className="muted" style={{ fontSize: 12 }}>
                ends in <code style={{ fontFamily: "'JetBrains Mono', monospace" }}>…{current.suffix}</code> · updated {new Date(current.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}
              </div>
            </div>
            <button type="button" className="btn ghost sm" onClick={() => void remove()} disabled={busy}>Remove</button>
          </div>
        ) : (
          <div style={{ padding: "10px 12px", borderRadius: 10, background: "rgba(92,102,115,.08)", border: "1px dashed #EDE8E1", fontSize: 13, color: "#5c6673" }}>
            No key on file. AI calls use the platform default.
          </div>
        )}

        <form onSubmit={save} style={{ display: "grid", gap: 10 }}>
          <label><span className="lbl">Provider</span>
            <select value={provider} onChange={(e) => setProvider(e.target.value as Summary["provider"])} style={inp}>
              {PROVIDERS.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}
            </select>
          </label>
          <label><span className="lbl">API key</span>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                type={show ? "text" : "password"}
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder={pick.paste}
                autoComplete="off"
                spellCheck={false}
                style={{ ...inp, fontFamily: "'JetBrains Mono', monospace", fontSize: 13 }}
                required
              />
              <button type="button" className="btn ghost sm" onClick={() => setShow((s) => !s)}>{show ? "Hide" : "Show"}</button>
            </div>
            <p className="muted" style={{ fontSize: 12, margin: "6px 0 0" }}>Get one from {pick.where}.</p>
          </label>
          {error && <p style={{ color: "var(--brick, #b24a31)", fontSize: 13, margin: 0 }}>{error}</p>}
          {ok && <p style={{ color: "#1e7f4f", fontSize: 13, margin: 0 }}>{ok}</p>}
          <div>
            <button type="submit" className="rel" disabled={busy || apiKey.trim().length < 10}>
              {busy ? "Checking…" : current ? "Replace key" : "Save key"}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
