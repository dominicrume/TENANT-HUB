/**
 * 151 — Printable Support Plan dossier. Rume, 2026-12-10: "the council
 * asked us to give the paperwork for Shafiqo. From when? From the whole
 * year. Now I need to print the whole year… How do I get to print the
 * whole document, all the 20, 30 we just checked? Will they all come in
 * under one document, one page?"
 *
 * Renders every category the tenant's Support Plan contains (AEW / Be
 * Healthy / Enjoy and Achieve / Making a Positive Contribution / Stay
 * Safe) with each objective, whether it's active, the action steps with
 * their completion dates + who ticked them + the per-step comment thread
 * (added in 149), the goal-level comments, and the overall client +
 * worker signatures captured on the plan.
 *
 * At the very end, a "Printed by" signature block captures the staff
 * member who's producing the printed snapshot FOR THE COUNCIL — the
 * single document signature at the bottom of the whole year's record.
 *
 * Opened via the "Print the plan" button on the Support Plan tab in a
 * new tab, from where staff hit Cmd/Ctrl + P.
 */
"use client";

import { useEffect, useState } from "react";
import { useParams } from "next/navigation";
import type { CanonicalTenant, SupportPlan } from "@tenant-hub/validation";
import { useAuth } from "../../../../../../contexts/AuthContext";

export default function SupportPlanPrintPage() {
  const { id } = useParams<{ id: string }>();
  const { profile } = useAuth();
  const [tenant, setTenant] = useState<CanonicalTenant | null>(null);
  const [plan, setPlan] = useState<SupportPlan | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      try {
        const [tR, fR] = await Promise.all([
          fetch(`/api/tenants/${id}`, { cache: "no-store" }),
          fetch(`/api/tenants/${id}/forms`, { cache: "no-store" }),
        ]);
        const t = tR.ok ? await tR.json() : null;
        const forms = fR.ok ? await fR.json() as Array<{ template_id?: string; data?: unknown }> : [];
        const match = forms.find((f) => f.template_id === "reliance-support-plan");
        setTenant(t);
        setPlan(match && match.data ? (match.data as SupportPlan) : null);
      } finally {
        setLoading(false);
      }
    })();
  }, [id]);

  if (loading) return <div style={{ padding: "2rem", fontFamily: "Sora, system-ui, sans-serif" }}>Loading support plan for printing…</div>;
  if (!tenant) return <div style={{ padding: "2rem", fontFamily: "Sora, system-ui, sans-serif", color: "#991B1B" }}>Tenant not found.</div>;
  if (!plan) return (
    <div style={{ padding: "2rem", fontFamily: "Sora, system-ui, sans-serif" }}>
      <h1 style={{ fontSize: 22, margin: "0 0 12px 0" }}>No Support Plan on file</h1>
      <p style={{ color: "#64748B", fontSize: 14 }}>Open the Support Plan tab on this tenant, build it, then return here to print.</p>
    </div>
  );

  const today = new Date().toLocaleDateString("en-GB");
  const activeCategories = plan.categories.filter((c) => c.objectives.some((o) => o.active));
  const totalActive = plan.categories.reduce((s, c) => s + c.objectives.filter((o) => o.active).length, 0);
  const totalSteps = plan.categories.reduce((s, c) => s + c.objectives.filter((o) => o.active).reduce((n, o) => n + o.steps.length, 0), 0);
  const completedSteps = plan.categories.reduce((s, c) => s + c.objectives.filter((o) => o.active).reduce((n, o) => n + o.steps.filter((st) => st.completed).length, 0), 0);

  return (
    <main style={{ padding: "24px 28px", fontFamily: "Sora, system-ui, sans-serif", color: "#0F1C2E", maxWidth: 820, margin: "0 auto", background: "#FFFFFF" }}>
      {/* On-screen only: Print button + close instruction. Hidden in @media print. */}
      <div className="no-print" style={{ display: "flex", gap: 10, marginBottom: 20 }}>
        <button
          onClick={() => window.print()}
          style={{ padding: "10px 16px", background: "#0F1C2E", color: "#fff", border: "none", borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: "pointer" }}
        >
          🖨 Print / save as PDF
        </button>
        <span style={{ fontSize: 12, color: "#64748B", alignSelf: "center" }}>
          Then close this tab. The on-screen button will not appear on the printed page.
        </span>
      </div>

      {/* Header */}
      <header style={{ borderBottom: "2px solid #0F1C2E", paddingBottom: 14, marginBottom: 20 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-end", gap: 20 }}>
          <div>
            <div style={{ fontSize: 11, color: "#64748B", textTransform: "uppercase", letterSpacing: "0.1em", fontWeight: 600 }}>Reliance Social Housing · Support Plan</div>
            <h1 style={{ margin: "6px 0 0 0", fontSize: 26, fontWeight: 700 }}>{tenant.full_name}</h1>
            <div style={{ fontSize: 13, color: "#334155", marginTop: 4 }}>
              {[tenant.room_number ? `Room ${tenant.room_number}` : null, tenant.address, tenant.postcode].filter(Boolean).join(" · ")}
            </div>
          </div>
          <div style={{ textAlign: "right", fontSize: 12, color: "#334155" }}>
            <div><b>Printed</b> {today}</div>
            <div><b>Printed by</b> {profile?.full_name ?? "—"}</div>
            {plan.initial_date && <div><b>Plan started</b> {plan.initial_date}</div>}
            {plan.review_date && <div><b>Next review</b> {plan.review_date}</div>}
          </div>
        </div>
        <div style={{ marginTop: 10, fontSize: 12, color: "#64748B" }}>
          {totalActive} active {totalActive === 1 ? "goal" : "goals"} · {completedSteps} of {totalSteps} steps completed
          {plan.support_workers && plan.support_workers.length > 0 && <> · support workers: {plan.support_workers.join(", ")}</>}
        </div>
      </header>

      {/* Categories + Objectives */}
      {activeCategories.map((cat) => (
        <section key={cat.category} style={{ marginBottom: 22, pageBreakInside: "avoid" }}>
          <h2 style={{ fontSize: 15, textTransform: "uppercase", letterSpacing: "0.08em", color: "#fff", background: "#0F1C2E", padding: "8px 12px", margin: "0 0 10px 0", borderRadius: 4 }}>{cat.category}</h2>
          {cat.objectives.filter((o) => o.active).map((obj) => {
            const stepsTotal = obj.steps.length;
            const stepsDone = obj.steps.filter((s) => s.completed).length;
            return (
              <div key={obj.id} style={{ marginBottom: 14, pageBreakInside: "avoid" }}>
                <h3 style={{ fontSize: 14, margin: "0 0 4px 0", fontWeight: 700, color: "#0F1C2E", display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
                  <span>{obj.title}</span>
                  <span style={{ fontSize: 11, fontWeight: 500, color: stepsDone === stepsTotal && stepsTotal > 0 ? "#1E7F4F" : "#64748B" }}>
                    {stepsDone} / {stepsTotal} steps
                  </span>
                </h3>
                <ol style={{ margin: "0 0 0 20px", padding: 0, fontSize: 12, color: "#0F1C2E" }}>
                  {obj.steps.map((s, i) => (
                    <li key={i} style={{ marginBottom: 6, lineHeight: 1.45 }}>
                      <span style={{ textDecoration: s.completed ? "line-through" : "none", color: s.completed ? "#64748B" : "#0F1C2E" }}>{s.description}</span>
                      {s.completed && (
                        <span style={{ fontSize: 11, color: "#1E7F4F", marginLeft: 6, fontWeight: 600 }}>
                          ✓ {s.completed_date}
                          {s.signed_by ? ` · ${s.signed_by}` : ""}
                        </span>
                      )}
                      {Array.isArray(s.comments) && s.comments.length > 0 && (
                        <ol style={{ margin: "4px 0 0 18px", padding: 0, fontSize: 11, color: "#334155", listStyle: "decimal" }}>
                          {s.comments.map((c, ci) => (
                            <li key={ci} style={{ marginBottom: 2 }}>
                              <span style={{ fontWeight: 600 }}>{c.by}</span>
                              <span style={{ color: "#64748B" }}> · {c.at.slice(0, 10)}</span>
                              <span> — {c.text}</span>
                            </li>
                          ))}
                        </ol>
                      )}
                    </li>
                  ))}
                </ol>
                {obj.comments && obj.comments.trim() && (
                  <div style={{ marginTop: 6, padding: "6px 10px", background: "#F8FAFC", borderLeft: "3px solid #CBD5E1", fontSize: 11, color: "#334155", whiteSpace: "pre-wrap" }}>
                    <b style={{ color: "#64748B" }}>Notes:</b> {obj.comments}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      ))}

      {plan.additional_needs && plan.additional_needs.trim() && (
        <section style={{ marginBottom: 22, pageBreakInside: "avoid" }}>
          <h2 style={{ fontSize: 14, color: "#0F1C2E", margin: "0 0 6px 0" }}>Additional needs</h2>
          <div style={{ fontSize: 12, whiteSpace: "pre-wrap", color: "#334155" }}>{plan.additional_needs}</div>
        </section>
      )}

      {/* Plan-level signatures (captured on the Support Plan tab). */}
      <section style={{ marginTop: 24, borderTop: "1px solid #CBD5E1", paddingTop: 14 }}>
        <h2 style={{ fontSize: 13, margin: "0 0 10px 0", textTransform: "uppercase", letterSpacing: "0.08em", color: "#64748B" }}>Signatures on the Support Plan</h2>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20 }}>
          <SigBox label="Client signature" image={plan.overall_client_signature} date={plan.overall_client_signature_date} />
          <SigBox label="Support worker signature" image={plan.overall_worker_signature} date={plan.overall_worker_signature_date} />
        </div>
      </section>

      {/* 151 — the "printing" signature block: whoever runs this print off
          for the council stamps their name + today's date at the very end.
          Separate from the plan signatures above, which belong to the
          actual plan creation/review event. */}
      <section style={{ marginTop: 22, borderTop: "2px solid #0F1C2E", paddingTop: 12, pageBreakInside: "avoid" }}>
        <h2 style={{ fontSize: 13, margin: "0 0 6px 0", textTransform: "uppercase", letterSpacing: "0.08em", color: "#64748B" }}>Printed-copy certification</h2>
        <p style={{ fontSize: 11, color: "#64748B", margin: "0 0 10px 0", lineHeight: 1.5 }}>
          The named member of staff below certifies that this printed snapshot is a true record of the digital Support Plan for {tenant.full_name} as held in Tenant Hub on the date printed.
        </p>
        <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 16, fontSize: 12 }}>
          <div>
            <div style={{ color: "#64748B", fontSize: 11, marginBottom: 2 }}>Printed by</div>
            <div style={{ fontWeight: 600 }}>{profile?.full_name ?? "—"}</div>
            {profile?.role && <div style={{ color: "#64748B", fontSize: 11, marginTop: 1 }}>{profile.role}</div>}
          </div>
          <div>
            <div style={{ color: "#64748B", fontSize: 11, marginBottom: 2 }}>Date</div>
            <div style={{ fontWeight: 600 }}>{today}</div>
          </div>
        </div>
        <div style={{ marginTop: 14, borderBottom: "1px solid #0F1C2E", height: 36 }} />
        <div style={{ fontSize: 10, color: "#64748B", marginTop: 4 }}>Signature of the staff member printing this record</div>
      </section>

      <style jsx global>{`
        @media print {
          .no-print { display: none !important; }
          body { background: #fff !important; }
          @page { margin: 14mm; }
        }
      `}</style>
    </main>
  );
}

function SigBox({ label, image, date }: { label: string; image?: string | null; date?: string | null }) {
  return (
    <div>
      <div style={{ fontSize: 11, color: "#64748B", marginBottom: 4 }}>{label}</div>
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt={label} style={{ maxHeight: 60, display: "block", background: "#FFF" }} />
      ) : (
        <div style={{ height: 60, borderBottom: "1px solid #CBD5E1", color: "#94A3B8", fontSize: 10, paddingTop: 44 }}>— not signed on the plan —</div>
      )}
      <div style={{ fontSize: 11, color: "#64748B", marginTop: 2 }}>{date || "—"}</div>
    </div>
  );
}
