"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { SIGNUP_SECTIONS, slotMatches, slotCompleteDigitally, type SignupSlot, type SignupDigitalCtx } from "../../lib/signup";
import { uploadFile, type FileItemView, type FilesResponse } from "../files/upload";
import { FileViewer } from "../files/FileViewer";
import { CameraCapture } from "../CameraCapture";
import { formatShortDate } from "../../lib/format";
import { DocChainPanel } from "./DocChainPanel";

/**
 * Sign-up pack — station 3 — laid out exactly as Reliance / Ash Shahada /
 * Dawson keep it on their drive: SECTION 1 to SECTION 7 (Osama, 2026-10-14).
 * Every slot shows filed / missing; each one can be filled by upload or
 * photographed; where the app already has the form, "Open form" goes
 * straight to it and the printed/PDF copy can be filed back here. "Always
 * give us the option to add a document" — every section has it.
 * The landlord-letterhead templates for auto-fill + e-signature arrive from
 * Osama; the slots are ready for them.
 */
export function SignupPackTab({ tenantId, onOpenTab }: { tenantId: string; onOpenTab?: (tab: string, subStep?: string) => void }) {
  const [data, setData] = useState<FilesResponse | null>(null);
  // 147 — alongside uploaded files, fetch the tenant record + the Reliance
  // pack snapshot so we can mark a slot "on file" when its digital form has
  // been filled, not only when a scanned paper doc has been uploaded. This
  // is the "dynamic nature" Rume asked for on 2026-12-10: Personal Details
  // / Missing Person / each consent should tick itself off the pack the
  // moment it's saved, without staff having to print + scan + upload.
  const [digital, setDigital] = useState<SignupDigitalCtx>({ tenant: null, pack: null });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<number | null>(null);
  const [camera, setCamera] = useState<{ slot: string; section: number } | null>(null);
  const [pending, setPending] = useState<{ slot: string; section: number } | null>(null);
  const [otherName, setOtherName] = useState<Record<number, string>>({});
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try { const r = await fetch(`/api/files?entity=tenant&id=${tenantId}`); if (r.ok) setData(await r.json()); } catch { /* keep */ }
  }, [tenantId]);
  const loadDigital = useCallback(async () => {
    try {
      // Live tenant record — authoritative for Personal Details completeness.
      const tR = await fetch(`/api/tenants/${tenantId}`, { cache: "no-store" });
      const tenant = tR.ok ? await tR.json() : null;
      // The Reliance pack lives inside tenant_forms with key "reliance-intake-pack".
      // Everything on the Consents / Missing Person / Referral steps lands in this JSON.
      const fR = await fetch(`/api/tenants/${tenantId}/forms`, { cache: "no-store" });
      const forms = fR.ok ? (await fR.json() as Array<{ template_id?: string; data?: unknown }>) : [];
      const packRow = forms.find((f) => f.template_id === "reliance-intake-pack");
      const pack = packRow && packRow.data ? (packRow.data as SignupDigitalCtx["pack"]) : null;
      setDigital({ tenant, pack });
    } catch { /* keep the previous snapshot — don't blank the UI on a transient fetch error (H8). */ }
  }, [tenantId]);
  useEffect(() => { void load(); void loadDigital(); }, [load, loadDigital]);

  const docs = (data?.items ?? []).filter((f) => f.kind === "document" && f.blobId);
  const viewable = docs;
  const uploadedFor = (slot: SignupSlot) => docs.find((d) => slotMatches(slot, d.name)) ?? null;
  const digitallyDone = (slot: SignupSlot) => slotCompleteDigitally(slot, digital);
  // A slot is "on file" if it has an uploaded doc OR its digital form is filled.
  const isOnFile = (slot: SignupSlot) => Boolean(uploadedFor(slot) || digitallyDone(slot));

  async function put(slot: string, section: number, file: File) {
    setBusy(slot); setError(null);
    try { await uploadFile({ entity: "tenant", id: tenantId, kind: "document", type: slot, file, section }); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Upload failed"); }
    finally { setBusy(null); setPending(null); }
  }

  const totalSlots = SIGNUP_SECTIONS.reduce((s, x) => s + x.slots.length, 0);
  const filedCount = SIGNUP_SECTIONS.reduce((s, x) => s + x.slots.filter(isOnFile).length, 0);

  return (
    <div style={{ marginTop: 20 }}>
      <div className="ch" style={{ padding: 0, border: "none", marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
        <h3 style={{ margin: 0, fontSize: 16 }}>Sign-up pack <span className="muted" style={{ fontWeight: 500 }}>· {filedCount} of {totalSlots} on file</span></h3>
        <Link href={`/tenants/${tenantId}/print`} target="_blank" className="btn ghost sm">Print the dossier</Link>
      </div>
      <p className="muted" style={{ margin: "0 0 14px", fontSize: 13 }}>Seven sections, the way the folders are kept. A row ticks green the moment its digital form is saved OR a scanned copy is uploaded — Personal Details, Missing Person, the four consents and the Referral all count themselves off the pack without a paper step. Where only paper exists (the PDF licences, HB claim pack), upload or photograph the signed copy.</p>
      {error && <p style={{ color: "var(--brick)", fontSize: 13 }}>{error}</p>}

      {/* 167 — H4 integrity panel: verifies that every signed post-intake
          document still matches its recorded hash, with per-link detail on
          demand. Self-hides when the chain is empty. */}
      <DocChainPanel tenantId={tenantId} />

      {SIGNUP_SECTIONS.map((sec) => {
        const extra = docs.filter((d) => d.section === sec.n && !sec.slots.some((sl) => slotMatches(sl, d.name)));
        const have = sec.slots.filter(isOnFile).length;
        return (
          <section className="card" key={sec.n} style={{ marginBottom: 14 }}>
            <div className="ch">
              <h3>Section {sec.n}{sec.title !== `Section ${sec.n}` ? <span className="muted" style={{ fontWeight: 500 }}> · {sec.title}</span> : null}</h3>
              <span className="muted">{sec.slots.length === 0 ? "nothing required yet" : `${have} / ${sec.slots.length}`}</span>
            </div>
            {sec.slots.map((sl) => {
              const f = uploadedFor(sl);
              const vi = f ? viewable.findIndex((v) => v.id === f.id) : -1;
              const dig = digitallyDone(sl);
              const onFile = Boolean(f) || dig;
              // 147 — three status states:
              //   · uploaded doc exists → "<filename> · <date> · <by>"
              //   · digital form filled (no doc) → "Filled digitally · tap Open form to review"
              //   · neither → "Not on file yet"
              const detail = f
                ? `${f.name} · ${formatShortDate(f.createdAt)}${f.uploadedBy ? ` · ${f.uploadedBy}` : ""}`
                : dig
                  ? "Filled digitally · tap Open form to review or Print to PDF"
                  : "Not on file yet";
              return (
                <div className="li" key={sl.name} style={{ alignItems: "center" }}>
                  <span aria-hidden="true" style={{ width: 22, height: 22, borderRadius: "50%", background: onFile ? "var(--live)" : "var(--brick)", color: "#fff", display: "grid", placeItems: "center", fontSize: 12, fontWeight: 700, flex: "none" }}>{onFile ? "✓" : "!"}</span>
                  <div className="body">
                    <b>
                      {sl.name}
                      {sl.pdf && <span className="tag" style={{ marginLeft: 6, background: "rgba(15,28,46,.06)", color: "var(--navy)", fontSize: 10.5 }}>PDF</span>}
                      {dig && !f && <span className="tag" style={{ marginLeft: 6, background: "rgba(30,127,79,.14)", color: "#1E7F4F", fontSize: 10.5 }}>DIGITAL</span>}
                    </b>
                    <p>{detail}</p>
                  </div>
                  <div className="btns">
                    {f && vi >= 0 && <button type="button" className="btn ghost sm" onClick={() => setOpen(vi)}>View</button>}
                    {sl.form && onOpenTab && <button type="button" className="btn ghost sm" onClick={() => onOpenTab(sl.form!, sl.subStep)}>Open form</button>}
                    <button type="button" className="btn ghost sm" disabled={busy === sl.name} onClick={() => setCamera({ slot: sl.name, section: sec.n })}>📷</button>
                    <button type="button" className={onFile ? "btn ghost sm" : "rel sm"} disabled={busy === sl.name} onClick={() => { setPending({ slot: sl.name, section: sec.n }); fileRef.current?.click(); }}>{busy === sl.name ? "Uploading…" : onFile ? "Replace" : "Upload"}</button>
                  </div>
                </div>
              );
            })}
            {extra.map((d) => { const vi = viewable.findIndex((v) => v.id === d.id); return (
              <div className="li" key={d.id} style={{ alignItems: "center" }}>
                <span aria-hidden="true" style={{ width: 22, height: 22, borderRadius: "50%", background: "var(--live)", color: "#fff", display: "grid", placeItems: "center", fontSize: 12, fontWeight: 700, flex: "none" }}>✓</span>
                <div className="body"><b>{d.name}</b><p>{formatShortDate(d.createdAt)}{d.uploadedBy ? ` · ${d.uploadedBy}` : ""}</p></div>
                {vi >= 0 && <button type="button" className="btn ghost sm" onClick={() => setOpen(vi)}>View</button>}
              </div>); })}
            <div className="li" style={{ background: "var(--cream)", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <input value={otherName[sec.n] ?? ""} onChange={(e) => setOtherName((o) => ({ ...o, [sec.n]: e.target.value }))} placeholder="Add another document to this section — name it" style={{ ...inp, flex: 1, minWidth: 220 }} />
              <button type="button" className="btn ghost sm" disabled={!(otherName[sec.n] ?? "").trim()} onClick={() => { setPending({ slot: otherName[sec.n]!.trim(), section: sec.n }); fileRef.current?.click(); }}>+ Add document</button>
            </div>
          </section>
        );
      })}

      <input ref={fileRef} type="file" accept="application/pdf,image/*,.doc,.docx" style={{ display: "none" }} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f && pending) void put(pending.slot, pending.section, f); }} />
      {camera && <CameraCapture facing="environment" title={`Photograph: ${camera.slot}`} onClose={() => setCamera(null)} onCapture={(f) => void put(camera.slot, camera.section, f)} />}
      {open !== null && viewable[open] && <FileViewer items={viewable} index={open} onClose={() => setOpen(null)} onChange={setOpen} canEdit={false} />}
    </div>
  );
}

const inp: React.CSSProperties = { minHeight: 38, padding: "6px 10px", borderRadius: 8, border: "1px solid var(--line)", fontSize: 13, fontFamily: "inherit", background: "var(--surface)" };
