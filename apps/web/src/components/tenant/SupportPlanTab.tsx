"use client";

import { useEffect, useRef, useState, useCallback } from "react";
import { CanonicalTenant } from "@tenant-hub/validation";
import { SUPPORT_PLAN_PRESETS, SupportPlan, SupportPlanObjective, SupportPlanStep, SupportPlanReview } from "@tenant-hub/validation";
import { DigitalSignaturePad } from "../form/DigitalSignaturePad";
import { useAuth } from "../../contexts/AuthContext";
import { toDateInput } from "../../lib/date-input";
import { toast } from "../../lib/toast";

export function SupportPlanTab({ tenantId, tenant }: { tenantId: string; tenant?: CanonicalTenant }) {
  const { profile } = useAuth();
  const [data, setData] = useState<SupportPlan | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch(`/api/tenants/${tenantId}/forms`);
    if (res.ok) {
      const forms = await res.json();
      const match = forms.find((f: any) => f.template_id === "reliance-support-plan");
      
      if (match && match.data && Object.keys(match.data).length > 0) {
        // 117 — initial_date and review_date on a stored plan may have been
        // written as ISO datetime by an earlier code path (or round-tripped
        // through a timestamptz column). Normalise before they reach the
        // date inputs — otherwise the fields render empty and the user hits
        // the same save-fails class as the tenant edit date bug.
        const stored = match.data as SupportPlan;
        setData({
          ...stored,
          initial_date: toDateInput(stored.initial_date),
          review_date: toDateInput(stored.review_date),
        });
      } else if (tenant) {
        // Auto-populate for the first time
        const initialPlan: SupportPlan = {
          tenant_id: tenantId,
          initial_date: new Date().toISOString().slice(0, 10),
          review_date: new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10), // 3 months
          support_workers: [profile?.full_name ?? "Staff"], // whoever is signed in and opening the plan — it's their initials on it
          categories: SUPPORT_PLAN_PRESETS.map(preset => ({
            category: preset.category,
            objectives: preset.objectives.map(obj => ({
              id: obj.id,
              title: obj.title,
              active: false,
              steps: obj.steps.map(step => ({
                description: step,
                completed: false,
              })),
              comments: "",
            })),
          })),
        };
        setData(initialPlan);
      }
    }
    setLoading(false);
  }, [tenantId, tenant, profile?.full_name]);

  useEffect(() => { void load(); }, [load]);

  // 170 — Rume (2026-12-14): "I noticed this did not save when I clicked
  // on Add — why the hell are sessions not being saved?" Before this,
  // updateObjective() only mutated local React state and `onSave()` only
  // fired from an explicit button at the bottom of the panel. Pressing Add
  // on a per-step note appeared to work but was lost on reload. Fixed with
  // a debounced autosave that persists every `data` change to the server,
  // with an AbortController so a burst of edits doesn't race in-flight
  // saves. The "Save Support Plan" button stays for a manual flush; the
  // status chip now reads "Autosaving… / ✓ Saved HH:MM:SS".
  const lastSavedRef = useRef<string | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveAbortRef = useRef<AbortController | null>(null);

  const persist = useCallback(async (payload: SupportPlan, source: "auto" | "manual") => {
    if (saveAbortRef.current) saveAbortRef.current.abort();
    const ctrl = new AbortController();
    saveAbortRef.current = ctrl;
    setSaving(true);
    setSaveMsg(null);
    try {
      const res = await fetch(`/api/tenants/${tenantId}/forms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ template_id: "reliance-support-plan", data: payload }),
        signal: ctrl.signal,
      });
      if (!res.ok) {
        const b = await res.json().catch(() => null);
        setSaveMsg(`✗ Save failed${b?.error ? ` — ${b.error}` : ""}`);
        toast.err(b?.error ?? "Support plan save failed");
        return;
      }
      lastSavedRef.current = JSON.stringify(payload);
      setSaveMsg(`✓ Saved ${new Date().toLocaleTimeString("en-GB")}`);
      if (source === "manual") toast.ok("Support plan saved");
      // 120 — broadcast so SessionsTab (and any other panel reading the plan)
      // re-fetches the active objectives without a full page reload.
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("support-plan:saved", { detail: { tenantId } }));
      }
    } catch (e) {
      if ((e as { name?: string })?.name === "AbortError") return;
      setSaveMsg("✗ Save failed — network error");
    } finally {
      if (saveAbortRef.current === ctrl) saveAbortRef.current = null;
      setSaving(false);
    }
  }, [tenantId]);

  async function onSave() {
    if (!data) return;
    if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null; }
    await persist(data, "manual");
  }

  // Debounced autosave on every data change. Skips the first fire so the
  // freshly-loaded plan doesn't ping the server with no user edit.
  useEffect(() => {
    if (!data) return;
    const serialized = JSON.stringify(data);
    if (lastSavedRef.current === null) { lastSavedRef.current = serialized; return; }
    if (lastSavedRef.current === serialized) return;
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => { void persist(data, "auto"); }, 800);
    return () => { if (saveTimerRef.current) { clearTimeout(saveTimerRef.current); saveTimerRef.current = null; } };
  }, [data, persist]);

  function updateObjective(catIdx: number, objIdx: number, updater: (obj: SupportPlanObjective) => SupportPlanObjective) {
    if (!data) return;
    const newData = { ...data };
    const cat = newData.categories[catIdx];
    if (!cat) return;
    const obj = cat.objectives[objIdx];
    if (!obj) return;
    cat.objectives[objIdx] = updater({ ...obj });
    setData(newData);
  }

  function addObjective(catIdx: number) {
    if (!data) return;
    const title = window.prompt("Enter new objective title:");
    if (!title) return;
    const newData = { ...data };
    const cat = newData.categories[catIdx];
    if (!cat) return;
    cat.objectives.push({
      id: `custom-${Date.now()}`,
      title,
      active: true,
      steps: [
        { description: "Identify first step", completed: false },
        { description: "Identify second step", completed: false }
      ],
      comments: ""
    });
    setData(newData);
  }

  function addStep(catIdx: number, objIdx: number) {
    if (!data) return;
    const desc = window.prompt("Enter new action step:");
    if (!desc) return;
    updateObjective(catIdx, objIdx, (o) => ({ ...o, steps: [...o.steps, { description: desc, completed: false }] }));
  }

  if (loading || !data) return <div style={{ padding: "40px", color: "#7A8499" }}>Loading Support Plan...</div>;

  return (
    <div style={{ marginTop: "20px", display: "flex", flexDirection: "column", gap: "24px" }}>
      
      {/* HEADER SECTION */}
      <div style={{ background: "#F8F4EF", padding: "20px", borderRadius: "12px", border: "1px solid #EDE8E1" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px", gap: 12, flexWrap: "wrap" }}>
          <h3 style={{ fontSize: "16px", fontWeight: 700, color: "var(--navy)", margin: 0, textTransform: "uppercase", letterSpacing: "0.05em" }}>Support Plan Header</h3>
          {/* 151 — Rume, 2026-12-10: the council asks for a printable annual
              dossier. Button opens the printable view in a new tab so staff
              can Cmd+P / Save-as-PDF without losing their edit session. */}
          <a
            href={`/tenants/${tenantId}/support-plan/print`}
            target="_blank"
            rel="noopener noreferrer"
            style={{ padding: "8px 14px", background: "var(--navy)", color: "#fff", borderRadius: "8px", fontSize: "12.5px", fontWeight: 700, textDecoration: "none", display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            🖨 Print the plan
          </a>
        </div>
        
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px" }}>
          <div>
            <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Tenant Name</label>
            <input type="text" value={tenant?.full_name || ""} disabled style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", background: "#f1f1f1" }} />
          </div>
          <div>
            <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Support Workers</label>
            <input type="text" value={data.support_workers.join(", ")} onChange={(e) => setData({...data, support_workers: e.target.value.split(",").map(s => s.trim())})} style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px" }} />
          </div>
          <div>
            <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Initial Plan Date</label>
            <input type="date" value={data.initial_date} onChange={(e) => setData({...data, initial_date: e.target.value})} style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px" }} />
          </div>
          <div>
            <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Next Review Due Date</label>
            <input type="date" value={data.review_date} onChange={(e) => setData({...data, review_date: e.target.value})} style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", fontWeight: 700, color: "var(--amber)" }} />
          </div>
        </div>
      </div>

      {/* CATEGORIES & OBJECTIVES */}
      {data.categories.map((cat, catIdx) => (
        // 151 — Rume, 2026-12-10, walking through Accessing Employment deep
        // inside the Enjoy and Achieve category: "there's no Enjoy and
        // Achieve here." The navy category header used to scroll out of
        // view when expanding multiple objectives below it. Making it
        // sticky inside the card so the category name stays visible no
        // matter which objective you've expanded.
        <div key={cat.category} style={{ border: "1px solid #EDE8E1", borderRadius: "12px" }}>
          <div style={{ background: "var(--navy)", padding: "14px 16px", color: "#fff", display: "flex", justifyContent: "space-between", alignItems: "center", position: "sticky", top: 0, zIndex: 2, borderTopLeftRadius: "12px", borderTopRightRadius: "12px" }}>
            <h4 style={{ margin: 0, fontSize: "15px", fontWeight: 700, letterSpacing: "0.02em" }}>{cat.category}</h4>
            <button 
              onClick={() => addObjective(catIdx)}
              style={{ background: "rgba(255,255,255,0.2)", border: "none", color: "#fff", padding: "4px 10px", borderRadius: "6px", fontSize: "12px", cursor: "pointer", fontWeight: "bold" }}
            >
              + Add Goal
            </button>
          </div>
          
          <div style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "16px" }}>
            {cat.objectives.map((obj, objIdx) => (
              <div key={obj.id} style={{ border: "1px solid #E2E8F0", borderRadius: "8px", overflow: "hidden" }}>
                {/* Objective Header Toggle */}
                <div 
                  style={{ background: obj.active ? "#F0FDF4" : "#F8FAFC", padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "center" }}
                >
                  <div style={{ display: "flex", alignItems: "center", gap: "12px", flex: 1 }}>
                    <input type="checkbox" checked={obj.active} onChange={() => updateObjective(catIdx, objIdx, (o) => ({...o, active: !o.active}))} style={{ width: "18px", height: "18px", cursor: "pointer" }} />
                    <input 
                      type="text" 
                      value={obj.title} 
                      onChange={(e) => updateObjective(catIdx, objIdx, (o) => ({...o, title: e.target.value}))} 
                      style={{ fontSize: "14px", fontWeight: 600, color: "var(--navy)", background: "transparent", border: "1px dashed transparent", width: "100%", outline: "none", padding: "2px" }} 
                      onFocus={(e) => e.target.style.borderBottom = "1px dashed #CBD5E1"}
                      onBlur={(e) => e.target.style.borderBottom = "1px dashed transparent"}
                    />
                  </div>
                  <div style={{ fontSize: "12px", color: obj.active ? "#1E7F4F" : "#94A3B8", fontWeight: 600 }}>
                    {obj.active ? "ACTIVE GOAL" : "INACTIVE"}
                  </div>
                </div>

                {/* Objective Steps (only show if active) */}
                {obj.active && (
                  <div style={{ padding: "16px", borderTop: "1px solid #E2E8F0", display: "flex", flexDirection: "column", gap: "16px" }}>
                    <div>
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
                        <h5 style={{ fontSize: "12px", color: "#7A8499", textTransform: "uppercase", margin: 0, fontWeight: 600 }}>Action Steps</h5>
                        <button onClick={() => addStep(catIdx, objIdx)} style={{ background: "none", border: "none", color: "var(--navy)", fontWeight: 600, fontSize: "11px", cursor: "pointer", textDecoration: "underline" }}>+ Add Step</button>
                      </div>
                      
                      <div style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                        {obj.steps.map((step, stepIdx) => (
                          <StepRow
                            key={stepIdx}
                            step={step}
                            workerName={profile?.full_name ?? "Support Worker"}
                            onToggle={(checked) => updateObjective(catIdx, objIdx, (o) => {
                              const newSteps = [...o.steps];
                              const s = newSteps[stepIdx];
                              if (!s) return o;
                              s.completed = checked;
                              if (checked && !s.completed_date) {
                                s.completed_date = new Date().toISOString().slice(0, 10);
                                // 149 — use the actual signed-in worker's name,
                                // not the literal string "Support Worker".
                                s.signed_by = profile?.full_name ?? "Support Worker";
                              }
                              return {...o, steps: newSteps};
                            })}
                            onEditDescription={(text) => updateObjective(catIdx, objIdx, (o) => {
                              const newSteps = [...o.steps];
                              const s = newSteps[stepIdx];
                              if (!s) return o;
                              s.description = text;
                              return {...o, steps: newSteps};
                            })}
                            onAddComment={(text, signature) => updateObjective(catIdx, objIdx, (o) => {
                              const newSteps = [...o.steps];
                              const s = newSteps[stepIdx];
                              if (!s) return o;
                              const comments = Array.isArray(s.comments) ? [...s.comments] : [];
                              comments.push({
                                at: new Date().toISOString(),
                                by: profile?.full_name ?? "Support Worker",
                                text,
                                signature,
                              });
                              s.comments = comments;
                              return {...o, steps: newSteps};
                            })}
                          />
                        ))}
                      </div>
                    </div>

                    <div>
                      <h5 style={{ fontSize: "12px", color: "#7A8499", textTransform: "uppercase", marginBottom: "8px", fontWeight: 600 }}>Comments / Notes</h5>
                      <textarea 
                        value={obj.comments || ""}
                        onChange={(e) => updateObjective(catIdx, objIdx, (o) => ({...o, comments: e.target.value}))}
                        placeholder="Add progress notes or remarks for this objective..."
                        style={{ width: "100%", minHeight: "80px", padding: "10px", borderRadius: "8px", border: "1px solid #E2E8F0", fontSize: "13px", boxSizing: "border-box" }}
                      />
                    </div>
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      ))}

      {/* ADDITIONAL NEEDS */}
      <div style={{ background: "#F8F4EF", border: "1px solid #EDE8E1", borderRadius: "12px", padding: "20px" }}>
        <h3 style={{ fontSize: "14px", fontWeight: 700, color: "var(--navy)", marginBottom: "8px" }}>Additional Needs / Anything Else</h3>
        <p style={{ fontSize: "12px", color: "#64748B", marginBottom: "16px" }}>Use this section to capture any other requirements, custom notes, or off-script support mechanisms needed for this tenant.</p>
        <textarea 
          value={data.additional_needs || ""}
          onChange={(e) => setData({...data, additional_needs: e.target.value})}
          placeholder="Enter any additional needs here..."
          style={{ width: "100%", minHeight: "120px", padding: "12px", borderRadius: "8px", border: "1px solid #CBD5E1", fontSize: "13px", boxSizing: "border-box" }}
        />
      </div>

      {/* 153 — REVIEWS surface. Reliance's paper booklet page 17 is the
          Support Plan Review — a quarterly (or sooner) check-in captured on
          one row per sitting. We render each review as a card with the
          date, the reviewer, what's changed, the next due date, and both
          signatures. "Add review" appends a fresh card seeded with today
          + the signed-in worker. */}
      <div style={{ background: "#FFFBEB", border: "1px solid #FDE68A", borderRadius: "12px", padding: "20px" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "12px", gap: 12, flexWrap: "wrap" }}>
          <div>
            <h3 style={{ fontSize: "14px", fontWeight: 700, color: "#78350F", margin: 0 }}>Support Plan Reviews</h3>
            <p style={{ fontSize: "12px", color: "#92400E", margin: "4px 0 0 0" }}>
              Every quarterly review goes here. The council reads this history when they renew the placement.
            </p>
          </div>
          <button
            onClick={() => {
              const today = new Date().toISOString().slice(0, 10);
              const next = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
              const newReview: SupportPlanReview = {
                review_date: today,
                reviewer: profile?.full_name ?? "Support Worker",
                summary: "",
                next_review_date: next,
              };
              setData({ ...data, reviews: [...(data.reviews ?? []), newReview] });
            }}
            style={{ padding: "8px 14px", background: "#78350F", color: "#fff", border: "none", borderRadius: "8px", fontSize: "12.5px", fontWeight: 700, cursor: "pointer" }}
          >
            + Add review
          </button>
        </div>

        {(!data.reviews || data.reviews.length === 0) && (
          <div style={{ padding: "16px", background: "#fff", borderRadius: "8px", border: "1px dashed #FDE68A", fontSize: "13px", color: "#92400E" }}>
            No reviews yet. The next one is due <strong>{data.review_date}</strong> — add it when it happens.
          </div>
        )}

        {data.reviews && data.reviews.map((rev, rIdx) => (
          <div key={rIdx} style={{ background: "#fff", border: "1px solid #FDE68A", borderRadius: "10px", padding: "16px", marginTop: "12px", breakInside: "avoid" }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "12px", marginBottom: "12px" }}>
              <div style={{ minWidth: 0 }}>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "4px" }}>Review date</label>
                <input
                  type="date"
                  value={rev.review_date}
                  onChange={(e) => {
                    const newReviews = [...(data.reviews ?? [])];
                    newReviews[rIdx] = { ...rev, review_date: e.target.value };
                    setData({ ...data, reviews: newReviews });
                  }}
                  style={{ width: "100%", padding: "8px", borderRadius: "6px", border: "1px solid #FDE68A", fontSize: "13px", boxSizing: "border-box" }}
                />
              </div>
              <div style={{ minWidth: 0 }}>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "4px" }}>Reviewed by</label>
                <input
                  type="text"
                  value={rev.reviewer}
                  onChange={(e) => {
                    const newReviews = [...(data.reviews ?? [])];
                    newReviews[rIdx] = { ...rev, reviewer: e.target.value };
                    setData({ ...data, reviews: newReviews });
                  }}
                  style={{ width: "100%", padding: "8px", borderRadius: "6px", border: "1px solid #FDE68A", fontSize: "13px", boxSizing: "border-box" }}
                />
              </div>
              <div style={{ minWidth: 0 }}>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "4px" }}>Next review due</label>
                <input
                  type="date"
                  value={rev.next_review_date || ""}
                  onChange={(e) => {
                    const newReviews = [...(data.reviews ?? [])];
                    newReviews[rIdx] = { ...rev, next_review_date: e.target.value };
                    setData({ ...data, reviews: newReviews, review_date: e.target.value || data.review_date });
                  }}
                  style={{ width: "100%", padding: "8px", borderRadius: "6px", border: "1px solid #FDE68A", fontSize: "13px", boxSizing: "border-box" }}
                />
              </div>
            </div>

            <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "4px" }}>What&apos;s changed since last review</label>
            <textarea
              value={rev.summary}
              onChange={(e) => {
                const newReviews = [...(data.reviews ?? [])];
                newReviews[rIdx] = { ...rev, summary: e.target.value };
                setData({ ...data, reviews: newReviews });
              }}
              rows={4}
              placeholder="Active goals this quarter, what's been achieved, what's still stuck, what changes we're making to the plan."
              style={{ width: "100%", padding: "10px", borderRadius: "6px", border: "1px solid #FDE68A", fontSize: "13px", boxSizing: "border-box", resize: "vertical" }}
            />

            <div className="no-print" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "12px", marginTop: "14px" }}>
              <DigitalSignaturePad
                label="Tenant signature"
                value={rev.tenant_signature}
                onChange={(b64) => {
                  const newReviews = [...(data.reviews ?? [])];
                  newReviews[rIdx] = { ...rev, tenant_signature: b64 };
                  setData({ ...data, reviews: newReviews });
                }}
              />
              <DigitalSignaturePad
                label="Worker signature"
                value={rev.worker_signature}
                onChange={(b64) => {
                  const newReviews = [...(data.reviews ?? [])];
                  newReviews[rIdx] = { ...rev, worker_signature: b64 };
                  setData({ ...data, reviews: newReviews });
                }}
              />
            </div>
          </div>
        ))}
      </div>

      {/* OVERALL SIGNATURE */}
      <div className="no-print" style={{ background: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "12px", padding: "20px" }}>
        <h3 style={{ fontSize: "14px", fontWeight: 700, color: "var(--navy)", marginBottom: "16px" }}>Digital Signatures</h3>
        <p style={{ fontSize: "12px", color: "#64748B", marginBottom: "16px" }}>By signing below, you agree to the active goals and steps outlined in this Support Plan.</p>
        
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "20px" }}>
          <div>
            <DigitalSignaturePad 
              label="Client Signature"
              value={data.overall_client_signature}
              onChange={(b64, dt) => setData({...data, overall_client_signature: b64, overall_client_signature_date: dt})}
            />
          </div>
          <div>
            <DigitalSignaturePad 
              label="Support Worker Signature"
              value={data.overall_worker_signature}
              onChange={(b64, dt) => setData({...data, overall_worker_signature: b64, overall_worker_signature_date: dt})}
            />
          </div>
        </div>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: "14px", marginTop: "10px" }}>
        <button
          onClick={onSave}
          disabled={saving}
          style={{
            minHeight: "48px",
            padding: "0 24px",
            borderRadius: "8px",
            border: "none",
            background: "var(--navy)",
            color: "#fff",
            fontWeight: 700,
            fontSize: "13px",
            cursor: saving ? "not-allowed" : "pointer",
          }}
        >
          {saving ? "Saving…" : "Save now"}
        </button>

        {saveMsg && (
          <span style={{ fontSize: "13px", color: saveMsg.startsWith("✓") ? "#1E7F4F" : "#E05252", fontWeight: 600 }}>
            {saveMsg}
          </span>
        )}
      </div>

    </div>
  );
}

/**
 * 149 — per-step row with its own threaded comments. Rume, 2026-12-10:
 * "we need a note on this one and this one and this one, separate… comment
 * number 1, 2, 3 like that." Each tick now captures date + worker name
 * (auto from auth, not the literal string "Support Worker"), and each step
 * carries its own sequential comment thread with who/when/what. The
 * goal-level "Comments / Notes" box stays for the overall narrative.
 */
function StepRow({
  step,
  workerName,
  onToggle,
  onEditDescription,
  onAddComment,
}: {
  step: SupportPlanStep;
  workerName: string;
  onToggle: (checked: boolean) => void;
  onEditDescription: (text: string) => void;
  onAddComment: (text: string, signature: string) => void;
}) {
  const [draft, setDraft] = useState("");
  // 170 — note-signing modal. Rume: "I need a signature to also be on this
  // part of it and it should prompt you to sign as you're saving." Pressing
  // Add/Enter now opens the pad; the note isn't posted until it's signed.
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [pendingSig, setPendingSig] = useState<string>("");
  const comments = Array.isArray(step.comments) ? step.comments : [];

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "8px", padding: "10px", background: "#F8FAFC", borderRadius: "6px" }}>
      <div style={{ display: "flex", alignItems: "flex-start", gap: "12px" }}>
        <input
          type="checkbox"
          checked={step.completed}
          onChange={(e) => onToggle(e.target.checked)}
          style={{ width: "16px", height: "16px", marginTop: "2px", cursor: "pointer" }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <input
            type="text"
            value={step.description}
            onChange={(e) => onEditDescription(e.target.value)}
            style={{
              fontSize: "13px",
              color: step.completed ? "#94A3B8" : "var(--navy)",
              textDecoration: step.completed ? "line-through" : "none",
              width: "100%",
              background: "transparent",
              border: "none",
              outline: "none",
            }}
          />
          {step.completed && (
            <div style={{ fontSize: "11px", color: "#1E7F4F", marginTop: "4px", fontWeight: 600 }}>
              ✓ Completed {step.completed_date} by {step.signed_by || workerName}
            </div>
          )}
        </div>
      </div>

      {/* Threaded per-step comments. One line each, with "<name> · <date> — <text>" so the paper trail reads sequentially.
          170 — each signed note now shows a ✍ chip with the worker's signature as a tooltip image so you can see *who* actually posted it. */}
      {comments.length > 0 && (
        <ol style={{ margin: "4px 0 0 28px", padding: 0, fontSize: "12px", color: "var(--navy)", listStyle: "decimal" }}>
          {comments.map((c, i) => (
            <li key={i} style={{ marginBottom: "6px", lineHeight: 1.4 }}>
              <span style={{ fontWeight: 600 }}>{c.by}</span>
              <span style={{ color: "#7A8499" }}> · {c.at.slice(0, 10)}</span>
              <span> — {c.text}</span>
              {c.signature && (
                <span title="Signed note — click to view signature" style={{ marginLeft: 8, display: "inline-flex", alignItems: "center", gap: 4, padding: "1px 7px", borderRadius: 10, background: "rgba(30,127,79,.1)", color: "#1E7F4F", fontSize: 10.5, fontWeight: 700, verticalAlign: "middle" }}>
                  <span aria-hidden="true">✍</span>signed
                </span>
              )}
              {c.signature && (
                <div style={{ marginTop: 4, marginLeft: 2 }}>
                  {/* Signature is a base64 data-URL, not a remote asset — next/image would add overhead without optimizing it. */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={c.signature} alt={`${c.by}'s signature`} style={{ height: 32, maxWidth: 160, border: "1px solid #EDE8E1", borderRadius: 4, background: "#fff", padding: 2 }} />
                </div>
              )}
            </li>
          ))}
        </ol>
      )}

      {/* Add-a-note row. Stays visible even on a completed step so a quarterly review can add "revisited" comments.
          170 — Add/Enter opens a sign-to-save modal; the note isn't appended until the worker signs. */}
      <div style={{ display: "flex", gap: "8px", marginLeft: "28px" }}>
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && draft.trim()) { setPendingText(draft.trim()); setPendingSig(""); }
          }}
          placeholder={`Add a note as ${workerName} — press Enter to sign`}
          style={{ flex: 1, minWidth: 0, padding: "6px 10px", borderRadius: "6px", border: "1px solid #E2E8F0", fontSize: "12px", background: "#FFFFFF" }}
        />
        <button
          type="button"
          disabled={!draft.trim()}
          onClick={() => { if (draft.trim()) { setPendingText(draft.trim()); setPendingSig(""); } }}
          style={{
            padding: "6px 12px",
            borderRadius: "6px",
            border: "1px solid var(--navy)",
            background: draft.trim() ? "var(--navy)" : "#FFFFFF",
            color: draft.trim() ? "#FFFFFF" : "var(--navy)",
            fontSize: "12px",
            fontWeight: 600,
            cursor: draft.trim() ? "pointer" : "not-allowed",
          }}
        >
          Add &amp; sign
        </button>
      </div>

      {/* 170 — Sign-to-save modal. Rume: "it should prompt you to sign as
          you're saving the information for the support session." Pressing
          Add doesn't post the note until the worker signs; Cancel abandons. */}
      {pendingText !== null && (
        <div role="dialog" aria-modal="true" aria-label="Sign this note to save"
          style={{ position: "fixed", inset: 0, background: "rgba(15,28,46,.55)", zIndex: 60, display: "grid", placeItems: "center", padding: 16 }}
          onClick={() => { setPendingText(null); setPendingSig(""); }}
        >
          <div onClick={(e) => e.stopPropagation()}
            style={{ width: "100%", maxWidth: 480, background: "#fff", borderRadius: 16, padding: 20, boxShadow: "0 20px 60px rgba(15,28,46,.24)", display: "grid", gap: 14 }}
          >
            <div>
              <h4 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: "var(--navy)" }}>Sign to save this note</h4>
              <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "#7A8499" }}>Signing as <strong>{workerName}</strong> · {new Date().toLocaleDateString("en-GB")}</p>
            </div>
            <div style={{ padding: "10px 12px", background: "#F8F4EF", borderRadius: 8, fontSize: 13, color: "var(--navy)", lineHeight: 1.4 }}>
              &ldquo;{pendingText}&rdquo;
            </div>
            <DigitalSignaturePad
              label="Your signature"
              value={pendingSig}
              onChange={(b64) => setPendingSig(b64)}
            />
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end", marginTop: 4 }}>
              <button
                type="button"
                onClick={() => { setPendingText(null); setPendingSig(""); }}
                style={{ minHeight: 44, padding: "0 16px", borderRadius: 8, border: "1px solid #EDE8E1", background: "#fff", color: "var(--navy)", fontWeight: 600, fontSize: 13, cursor: "pointer", fontFamily: "inherit" }}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!pendingSig || !pendingSig.startsWith("data:image")}
                onClick={() => {
                  onAddComment(pendingText, pendingSig);
                  setPendingText(null); setPendingSig(""); setDraft("");
                }}
                style={{ minHeight: 44, padding: "0 20px", borderRadius: 8, border: "none", background: (!pendingSig || !pendingSig.startsWith("data:image")) ? "#B8BFCC" : "var(--navy)", color: "#fff", fontWeight: 700, fontSize: 13, cursor: (!pendingSig || !pendingSig.startsWith("data:image")) ? "not-allowed" : "pointer", fontFamily: "inherit" }}
              >
                Sign &amp; save note
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
