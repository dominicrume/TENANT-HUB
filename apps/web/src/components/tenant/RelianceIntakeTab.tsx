"use client";

import { useEffect, useState, useCallback } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CanonicalTenant, ReliancePack } from "@tenant-hub/validation";
import { DigitalSignaturePad } from "../form/DigitalSignaturePad";
import { toDateInput } from "../../lib/date-input";
import { toast } from "../../lib/toast";

// The tabs inside the Reliance Intake wizard
type Step = "dashboard" | "referral" | "missing-person" | "stage2" | "consents" | "licences";
const STEPS: readonly Step[] = ["dashboard", "referral", "missing-person", "stage2", "consents", "licences"];

// 157 — labels for the linear "Next step" button in the footer. Order mirrors
// STEPS; the Next button on `licences` cycles back to `dashboard` so a staff
// member who worked through the whole pack lands back on the tracker.
const STEP_LABELS: Record<Step, string> = {
  "dashboard": "Pack Tracker",
  "referral": "Initial Assessment",
  "missing-person": "Missing Person",
  "stage2": "Stage 2 & Agreement",
  "consents": "Consents & Policies",
  "licences": "Licences & Authorisation",
};

// 153 — Reliance Wave 2 enums. Picked from the booklet pages' printed
// checkbox lists so the structured values match what the HA already uses
// on paper (no mapping layer required when staff compare the two).
const GENDER_OPTIONS = ["Male", "Female", "Non-binary", "Prefer not to say"] as const;
const MARITAL_OPTIONS = ["Single", "Married", "Civil Partnership", "Separated", "Divorced", "Widowed", "Prefer not to say"] as const;
const ETHNICITY_OPTIONS = [
  "White British", "White Irish", "Any other White background",
  "Mixed — White & Black Caribbean", "Mixed — White & Black African", "Mixed — White & Asian", "Any other mixed background",
  "Asian / Asian British — Indian", "Asian / Asian British — Pakistani", "Asian / Asian British — Bangladeshi", "Any other Asian background",
  "Black / Black British — Caribbean", "Black / Black British — African", "Any other Black background",
  "Arab", "Chinese", "Other ethnic group", "Prefer not to say",
] as const;
const RELIGION_OPTIONS = ["None", "Christian", "Muslim", "Hindu", "Sikh", "Jewish", "Buddhist", "Other", "Prefer not to say"] as const;
const ORIENTATION_OPTIONS = ["Heterosexual", "Gay / Lesbian", "Bisexual", "Other", "Prefer not to say"] as const;
const COMMUNICATION_NEEDS = ["Interpreter required", "Large print", "British Sign Language", "Easy-read / plain language", "Hearing loop", "None"] as const;

export function RelianceIntakeTab({ tenantId, tenant }: { tenantId: string; tenant?: CanonicalTenant }) {
  const [data, setData] = useState<ReliancePack | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  // 141 — the Sign-up pack's "Open form" for Missing persons / Fire
  // evacuation / Confidentiality / Weekly service charge agreement deep-links
  // via ?tab=reliance-intake&step=<name>. Seed state from that so the user
  // lands on the exact sub-page, not the dashboard.
  const searchParams = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const initialStep: Step = (() => {
    const q = searchParams?.get("step");
    return q && (STEPS as readonly string[]).includes(q) ? (q as Step) : "dashboard";
  })();
  const [step, setStep] = useState<Step>(initialStep);
  // 157 — the per-section advisory is dismissible for the session. Once a
  // staff member has read "3 required items still outstanding", we don't
  // nag them on every subsequent save; the items stay visible on the
  // relevant sections themselves.
  const [advisoryDismissed, setAdvisoryDismissed] = useState(false);
  // Deep-linked re-navigation: if the user clicks "Open form" again while
  // already on the Reliance tab, update the step from the URL.
  useEffect(() => {
    const q = searchParams?.get("step");
    if (q && (STEPS as readonly string[]).includes(q) && q !== step) {
      setStep(q as Step);
    }
    // step isn't in deps on purpose — we only react to URL changes, not
    // internal step changes (those are user-driven and already in sync).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);
  // 157 — reset "✓ Saved" state when the user switches step so the Next
  // button is disabled again until they save on the new step. Prevents
  // accidentally skipping a half-filled section by clicking Next from
  // state that was successful two steps back.
  useEffect(() => {
    setSaveMsg(null);
  }, [step]);

  const load = useCallback(async () => {
    setLoading(true);
    const res = await fetch(`/api/tenants/${tenantId}/forms`);
    if (res.ok) {
      const forms = await res.json();
      const match = forms.find((f: any) => f.template_id === "reliance-intake-pack");
      
      if (match && match.data && Object.keys(match.data).length > 0) {
        setData(match.data as ReliancePack);
      } else if (tenant) {
        // First time loading - Auto Populate from Core Tenant!
                // 117 — tenant.dob comes from pg as an ISO datetime; HTML date inputs
        // reject that and render empty, same silent-save class as commit 115.
        // Normalise before seeding the pack.
        const dobNorm = toDateInput(tenant.dob);
        const initialPack: ReliancePack = {
          tracker: {},
          referral: {
            date_of_assessment: new Date().toISOString().slice(0, 10),
            title: tenant.title,
            first_name: tenant.full_name?.split(" ")[0],
            surname: tenant.full_name?.split(" ").slice(1).join(" "),
            dob: dobNorm,
            nino: tenant.nino,
            mobile_no: tenant.mobile,
            home_no: tenant.mobile, // Fallback
            previous_address: tenant.address,
            postcode: tenant.postcode,
            registered_gp: tenant.doctor || "",
            support_needs: [],
            communication_needs: [],
            criteria_met: false,
            placement_awarded: false,
            uses_drugs: false,
            uses_alcohol: false,
            alcohol_issue: false
          },
          missing_person: {
            full_name: tenant.full_name,
            dob: dobNorm,
            nino: tenant.nino,
            mobile_number: tenant.mobile,
            address: tenant.address,
            next_of_kin_name: tenant.nok_name,
            next_of_kin_contact: tenant.nok_phone,
            next_of_kin_relationship: tenant.nok_relationship,
            next_of_kin_address: tenant.nok_address ?? undefined,
          },
          consents: {},
          licences: {}
        };
        setData(initialPack);
      }
    }
    setLoading(false);
  }, [tenantId, tenant]);

  useEffect(() => { void load(); }, [load]);

  async function onSave() {
    if (!data) return;
    setSaving(true);
    setSaveMsg(null);

    // 157 — save is now per-section. The old gate refused to save ANY
    // section until BCC Housing Benefit Consent + Service Charge Agreement +
    // Next-of-Kin Name were all present, which blocked a staff member who
    // had just signed Confidentiality from saving at all. The missing-fields
    // list now drives an inline advisory panel (see footer, below the save
    // button), never a toast error that blocks. Staff save their section
    // and come back to the outstanding items later.

    // 138 — before saving, re-sync the tenant-derived fields on the Missing
    // Person snapshot so a later print/export of the pack has the latest
    // name/DOB/address/NINO/mobile from the tenant record. The UI always
    // shows LIVE (via ReadOnly) but the saved pack is a self-contained
    // snapshot; we keep the two consistent at save time.
    const syncedData: ReliancePack = {
      ...data,
      missing_person: {
        ...data.missing_person,
        full_name:     tenant?.full_name ?? data.missing_person.full_name,
        dob:           toDateInput(tenant?.dob) || data.missing_person.dob,
        nino:          tenant?.nino ?? data.missing_person.nino,
        mobile_number: tenant?.mobile ?? data.missing_person.mobile_number,
        address:       [tenant?.address, tenant?.postcode].filter(Boolean).join(", ") || data.missing_person.address,
      },
    };

    // Save to Forms DB
    const res = await fetch(`/api/tenants/${tenantId}/forms`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ template_id: "reliance-intake-pack", data: syncedData }),
    });

    // 127 / silent-save hygiene: the HB-status PATCH used to fire-and-forget;
    // a 401 or 403 left the user believing their save stuck while the critical
    // revenue flag silently didn't update. Capture the response, surface a
    // toast on failure, and refuse to mark the whole save "✓" until the
    // tenant status actually synced.
    const patchRes = await fetch(`/api/tenants/${tenantId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        // 'active' (Green) if they signed consent and have a reference.
        // 'suspended' (Red/At Risk) if critical revenue documents are missing.
        housing_benefit_status: (data.consents.bcc_housing_benefit_consent_signed_by && data.tracker.housing_benefit_reference) ? "active" : "suspended"
      })
    });

    setSaving(false);
    if (!res.ok) {
      setSaveMsg("✗ Save failed");
      toast.err("Reliance pack save failed");
      return;
    }
    if (!patchRes.ok) {
      const body = await patchRes.json().catch(() => null);
      setSaveMsg("✗ HB status did not sync");
      toast.err(body?.error ?? "Housing-benefit status did not sync — try again");
      return;
    }
    setSaveMsg(`✓ Saved at ${new Date().toLocaleTimeString("en-GB")}`);
    toast.ok("Reliance pack saved");
  }

  function handlePrint() {
    // Basic validation before printing
    if (!data?.consents?.bcc_housing_benefit_consent_signed_by || !data?.consents?.service_charge_agreement_signed_by) {
      const ok = window.confirm("Warning: Some critical consents are missing signatures. Are you sure you want to print an incomplete pack?");
      if (!ok) return;
    }
    window.open(`/print/${tenantId}`, "_blank");
  }

  if (loading || !data) return <div style={{ padding: "40px", color: "#7A8499" }}>Loading Reliance Pack...</div>;

  // 157 — the three "critical revenue" items that used to hard-block the
  // save. Still tracked so the advisory in the footer can name them, but
  // never again used to refuse a save.
  const missing: string[] = [];
  if (!data.consents?.bcc_housing_benefit_consent_signed_by) missing.push("BCC Housing Benefit Consent");
  if (!data.consents?.service_charge_agreement_signed_by) missing.push("Service Charge Agreement");
  if (!data.missing_person?.next_of_kin_name) missing.push("Next of Kin Name");

  const canAdvance = saveMsg?.startsWith("✓") ?? false;
  // Non-null assertion is safe: the modulo guarantees an in-range index into
  // a fixed-length readonly tuple. (TS's `noUncheckedIndexedAccess` widens
  // every array read to T | undefined, which doesn't apply here.)
  const nextStep: Step = STEPS[(STEPS.indexOf(step) + 1) % STEPS.length]!;

  const handleTrackerChange = (key: keyof ReliancePack["tracker"], value: string) => {
    setData({ ...data, tracker: { ...data.tracker, [key]: value } });
  };
  const handleRefChange = (key: keyof ReliancePack["referral"], value: any) => {
    setData({ ...data, referral: { ...data.referral, [key]: value } });
  };
  const handleMissingChange = (key: keyof ReliancePack["missing_person"], value: string) => {
    setData({ ...data, missing_person: { ...data.missing_person, [key]: value } });
  };
  const handleConsentChange = (key: keyof ReliancePack["consents"], value: string) => {
    setData({ ...data, consents: { ...data.consents, [key]: value } });
  };
  const handleLicenceChange = (key: keyof NonNullable<ReliancePack["licences"]>, value: string) => {
    setData({ ...data, licences: { ...(data.licences ?? {}), [key]: value } });
  };

  async function notifyNextOfKin() {
    if (!data?.missing_person.next_of_kin_contact) {
      toast.err("Please provide a contact number first.");
      return;
    }
    const res = await fetch("/api/communications", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        tenant_id: tenantId,
        channel: "sms",
        message_type: "notification",
        to_phone: data.missing_person.next_of_kin_contact,
        content: `Hello, you have been listed as the Next of Kin / Emergency Contact for ${data.missing_person.full_name || tenant?.full_name} at Reliance Social Housing. You will be contacted in the event of an emergency or if they are reported missing. Reply STOP to opt out.`
      })
    });
    if (res.ok) {
      toast.ok("SMS notification sent to next of kin");
    } else {
      toast.err("Could not send SMS — check the number and try again");
    }
  }

  const today = new Date().toISOString().slice(0, 10);

  return (
    <div style={{ marginTop: "20px", display: "flex", flexDirection: "column", gap: "24px" }}>
      
      {/* Wizard Header */}
      <div style={{ display: "flex", gap: "12px", borderBottom: "2px solid #EDE8E1", paddingBottom: "12px" }}>
        {[
          { id: "dashboard", label: "Pack Tracker" },
          { id: "referral", label: "Initial Assessment" },
          { id: "missing-person", label: "Missing Person" },
          { id: "stage2", label: "Stage 2 & Agreement" },
          { id: "consents", label: "Consents & Policies" },
          { id: "licences", label: "Licences & Authorisation" }
        ].map(s => (
          <button
            key={s.id}
            onClick={() => setStep(s.id as Step)}
            style={{
              padding: "8px 16px",
              borderRadius: "20px",
              border: "none",
              fontWeight: 700,
              fontSize: "13px",
              cursor: "pointer",
              background: step === s.id ? "var(--navy)" : "#F8FAFC",
              color: step === s.id ? "#fff" : "#64748B",
            }}
          >
            {s.label}
          </button>
        ))}
      </div>

      {/* STEP 1: DASHBOARD TRACKER */}
      {step === "dashboard" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          
          <div style={{ background: "#FEF2F2", border: "1px solid #FCA5A5", borderRadius: "12px", padding: "20px" }}>
             <h3 style={{ margin: "0 0 12px 0", color: "#991B1B", fontSize: "15px", display: "flex", alignItems: "center", gap: "8px" }}>
               <span>⚠️</span> Revenue Protection (Housing Benefit)
             </h3>
             <p style={{ fontSize: "13px", color: "#7F1D1D", marginBottom: "16px" }}>The Housing Benefit Claim and BCC Consent must be completed immediately upon arrival to secure revenue for the business.</p>
             
             <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px" }}>
               <div>
                 <label style={{ display: "block", fontSize: "12px", color: "#991B1B", fontWeight: 600, marginBottom: "6px" }}>BCC Consent Signed?</label>
                 <div style={{ padding: "10px", background: "#fff", borderRadius: "8px", border: "1px solid #FCA5A5", fontSize: "13px", color: data.consents.bcc_housing_benefit_consent_signed_by ? "#15803D" : "#DC2626", fontWeight: 700 }}>
                   {data.consents.bcc_housing_benefit_consent_signed_by ? `✓ Yes, by ${data.consents.bcc_housing_benefit_consent_signed_by}` : "✗ MISSING"}
                 </div>
               </div>
               <div>
                 <label style={{ display: "block", fontSize: "12px", color: "#991B1B", fontWeight: 600, marginBottom: "6px" }}>HB Claim Reference Number</label>
                 <input 
                   type="text" 
                   placeholder="Enter HB Ref (e.g. HB123456)" 
                   value={data.tracker.housing_benefit_reference || ""}
                   onChange={(e) => handleTrackerChange("housing_benefit_reference", e.target.value)}
                   style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #FCA5A5", fontSize: "13px", fontWeight: 700 }}
                 />
               </div>
             </div>
          </div>

          <div style={{ background: "#F8FAFC", border: "1px solid #E2E8F0", borderRadius: "12px", padding: "20px" }}>
            <h3 style={{ margin: "0 0 16px 0", color: "var(--navy)", fontSize: "15px" }}>Intake Checklist</h3>
            <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              {[
                { key: "housing_benefit_claim_date", label: "Housing Benefit Claim" },
                { key: "personal_details_date", label: "Personal Details" },
                { key: "missing_person_date", label: "Missing Person Form" },
                { key: "initial_assessment_date", label: "Initial Assessment" },
                { key: "service_charge_date", label: "Service Charge Agreement" },
                { key: "confidentiality_date", label: "Confidentiality Form" },
                { key: "risk_support_plan_date", label: "Risk Assessment / Support Plan" }
              ].map(item => {
                const isChecked = !!data.tracker[item.key as keyof ReliancePack["tracker"]];
                return (
                  <div key={item.key} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px", background: "#fff", borderRadius: "8px", border: "1px solid #E2E8F0" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                      <input 
                        type="checkbox" 
                        checked={isChecked}
                        onChange={(e) => handleTrackerChange(item.key as keyof ReliancePack["tracker"], e.target.checked ? today : "")}
                        style={{ width: "18px", height: "18px", cursor: "pointer" }}
                      />
                      <span style={{ fontSize: "14px", fontWeight: 600, color: "var(--navy)", textDecoration: isChecked ? "line-through" : "none" }}>{item.label}</span>
                    </div>
                    {isChecked && <span style={{ fontSize: "12px", color: "#1E7F4F", fontWeight: 600 }}>Completed {data.tracker[item.key as keyof ReliancePack["tracker"]]}</span>}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {/* STEP 2: REFERRAL / INITIAL ASSESSMENT — Stage 1 (pages 5-6 of the
          Reliance booklet). Health + contacts + substance use are in the
          stage2 step (step 4) since they're Stage-2 of the paper booklet. */}
      {step === "referral" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          {/* Auto-populated from the tenant record — same read-only pattern
              as the Missing Person panel. Support worker never retypes. */}
          <div style={{ background: "#F8F4EF", padding: "20px", borderRadius: "12px", border: "1px solid #EDE8E1" }}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "15px", color: "var(--navy)" }}>Already on file</h3>
            <p className="muted" style={{ margin: "0 0 14px 0", fontSize: "12px" }}>
              From the tenant record — tap <a href={`/tenants/${tenantId}`} style={{ color: "var(--navy)", textDecoration: "underline" }}>Personal details</a> to change.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px" }}>
              <ReadOnly label="First name" value={tenant?.full_name?.split(" ")[0]} />
              <ReadOnly label="Surname" value={tenant?.full_name?.split(" ").slice(1).join(" ")} />
              <ReadOnly label="Date of birth" value={toDateInput(tenant?.dob)} />
              <ReadOnly label="NINO" value={tenant?.nino} />
              <ReadOnly label="Mobile" value={tenant?.mobile} />
              <ReadOnly label="Current address" value={[tenant?.address, tenant?.postcode].filter(Boolean).join(", ") || undefined} fullWidth />
            </div>
          </div>

          {/* Stage-1 fields (booklet page 5, "Personal Details" continuation
              and bottom of referral). Place of birth, work number, gender,
              marital status, reason for homelessness, current medications. */}
          <div style={{ background: "#fff", padding: "20px", borderRadius: "12px", border: "1px solid #EDE8E1" }}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "15px", color: "var(--navy)" }}>Stage 1 — Personal details continued</h3>
            <p className="muted" style={{ margin: "0 0 14px 0", fontSize: "12px" }}>
              The rest of what Birmingham City Council needs for a Housing Benefit assessment.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px" }}>
              <TextInput label="Place of birth" value={data.referral.place_of_birth} onChange={(v: string) => handleRefChange("place_of_birth", v)} />
              <TextInput label="Work number" value={data.referral.work_no} onChange={(v: string) => handleRefChange("work_no", v)} />
              <SelectInput label="Gender" value={data.referral.gender} options={GENDER_OPTIONS} onChange={(v: string) => handleRefChange("gender", v)} />
              <SelectInput label="Marital status" value={data.referral.marital_status} options={MARITAL_OPTIONS} onChange={(v: string) => handleRefChange("marital_status", v)} />
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Reason for homelessness</label>
                <textarea
                  value={data.referral.reason_for_homelessness || ""}
                  onChange={(e) => handleRefChange("reason_for_homelessness", e.target.value)}
                  rows={3}
                  placeholder="In their own words — eviction, relationship breakdown, leaving care, discharged from hospital, left prison, fleeing violence, etc."
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Current medications</label>
                <textarea
                  value={data.referral.medication || ""}
                  onChange={(e) => handleRefChange("medication", e.target.value)}
                  rows={2}
                  placeholder="One per line — name, dose, frequency (e.g. Sertraline 50mg, once daily)"
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>
            </div>
          </div>

          {/* Diversity Monitoring (booklet page 7). Required by BCC for
              equalities reporting; the paper form has every one of these as
              a printed checkbox list — we mirror that with structured
              selects so the answers roll up cleanly for reports. */}
          <div style={{ background: "#F8FAFC", padding: "20px", borderRadius: "12px", border: "1px solid #E2E8F0" }}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "15px", color: "var(--navy)" }}>Diversity monitoring</h3>
            <p className="muted" style={{ margin: "0 0 14px 0", fontSize: "12px" }}>
              Reliance reports these to BCC in aggregate — individual answers are not shared externally.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px" }}>
              <SelectInput label="Ethnic origin" value={data.referral.ethnicity} options={ETHNICITY_OPTIONS} onChange={(v: string) => handleRefChange("ethnicity", v)} />
              <SelectInput label="Religion" value={data.referral.religion} options={RELIGION_OPTIONS} onChange={(v: string) => handleRefChange("religion", v)} />
              <SelectInput label="Sexual orientation" value={data.referral.sexual_orientation} options={ORIENTATION_OPTIONS} onChange={(v: string) => handleRefChange("sexual_orientation", v)} />
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "8px" }}>Communication needs</label>
                <div style={{ display: "flex", flexWrap: "wrap", gap: "12px" }}>
                  {COMMUNICATION_NEEDS.map((opt) => {
                    const checked = (data.referral.communication_needs || []).includes(opt);
                    return (
                      <label key={opt} style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "13px", background: "#fff", padding: "6px 12px", borderRadius: "999px", border: "1px solid #E2E8F0", cursor: "pointer" }}>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            const cur = data.referral.communication_needs || [];
                            handleRefChange("communication_needs", e.target.checked ? [...cur, opt] : cur.filter((x: string) => x !== opt));
                          }}
                        />
                        {opt}
                      </label>
                    );
                  })}
                </div>
                <TextInput label="Details (if 'Interpreter' or 'Other' selected)" value={data.referral.communication_needs_details} onChange={(v: string) => handleRefChange("communication_needs_details", v)} />
              </div>
            </div>
          </div>

          {/* Financial information (booklet page 8). Income sources, benefits
              in payment, total received, frequency, debts and gambling — the
              latter two flagged for the Support Plan if present. */}
          <div style={{ background: "#fff", padding: "20px", borderRadius: "12px", border: "1px solid #EDE8E1" }}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "15px", color: "var(--navy)" }}>Financial information</h3>
            <p className="muted" style={{ margin: "0 0 14px 0", fontSize: "12px" }}>
              What&apos;s coming in each week. Debts and gambling flag an Achieve-Economic-Wellbeing support need in the plan.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px" }}>
              <TextInput label="Income sources" value={data.referral.income_sources} onChange={(v: string) => handleRefChange("income_sources", v)} />
              <TextInput label="Benefits in payment" value={data.referral.benefits} onChange={(v: string) => handleRefChange("benefits", v)} />
              <TextInput label="Total amount received (£)" value={data.referral.total_amount_received} onChange={(v: string) => handleRefChange("total_amount_received", v)} />
              <SelectInput label="Frequency" value={data.referral.income_frequency} options={["Weekly", "Fortnightly", "Four-weekly", "Monthly"] as const} onChange={(v: string) => handleRefChange("income_frequency", v)} />
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Debts (who, how much, status)</label>
                <textarea
                  value={data.referral.debts || ""}
                  onChange={(e) => handleRefChange("debts", e.target.value)}
                  rows={2}
                  placeholder="e.g. Council Tax arrears Birmingham CC £420 — active, DWP overpayment £1,200 — deductions in place"
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>
              <TextInput label="Gambling issues?" value={data.referral.gambling_issues} onChange={(v: string) => handleRefChange("gambling_issues", v)} />
            </div>
          </div>

          {/* Criminal record (booklet page 9). Reliance needs this for risk
              assessment and to decide room placement. Blank = no record. */}
          <div style={{ background: "#FEF3C7", padding: "20px", borderRadius: "12px", border: "1px solid #FDE68A" }}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "15px", color: "#78350F" }}>Criminal record</h3>
            <p style={{ margin: "0 0 14px 0", fontSize: "12px", color: "#92400E" }}>
              Leave blank if there is no record. Reliance needs this for risk assessment and room placement — it is not shared outside the support team.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px" }}>
              <SelectInput label="Criminal record?" value={data.referral.criminal_record} options={["No", "Spent", "Unspent"] as const} onChange={(v: string) => handleRefChange("criminal_record", v)} />
              <TextInput label="Nature of offence" value={data.referral.offence_nature} onChange={(v: string) => handleRefChange("offence_nature", v)} />
              <TextInput label="Date of offence" type="date" value={data.referral.offence_date} onChange={(v: string) => handleRefChange("offence_date", v)} />
              <TextInput label="Sentence" value={data.referral.offence_sentence} onChange={(v: string) => handleRefChange("offence_sentence", v)} />
            </div>
          </div>

          {/* Stage 1 declaration signature (booklet page 9 bottom). */}
          <div style={{ background: "#fff", padding: "20px", borderRadius: "12px", border: "1px solid #EDE8E1" }}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "15px", color: "var(--navy)" }}>Stage 1 declaration</h3>
            <p className="muted" style={{ margin: "0 0 14px 0", fontSize: "12px" }}>
              I confirm the information above is true and complete to the best of my knowledge.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "16px", alignItems: "start" }}>
              <ReadOnly label="Name" value={tenant?.full_name} />
              <ReadOnly label="Date signed" value={data.referral.stage1_date || undefined} />
              <div style={{ gridColumn: "1 / -1" }}>
                <DigitalSignaturePad
                  label="Tenant signature"
                  value={data.referral.stage1_signed_by || ""}
                  onChange={(dataUrl: string, dt: string) => {
                    handleRefChange("stage1_signed_by", dataUrl);
                    if (dataUrl && !data.referral.stage1_date) {
                      handleRefChange("stage1_date", dt);
                    }
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP 4: STAGE 2 — Health, external agency contacts, substance use,
          and the Support Agreement signed by both the tenant and a worker.
          Booklet pages 10-12. */}
      {step === "stage2" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          {/* Office-use block (page 10 top) — referral received, awarded? */}
          <div style={{ background: "#F8FAFC", padding: "20px", borderRadius: "12px", border: "1px solid #E2E8F0" }}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "15px", color: "var(--navy)" }}>Office use</h3>
            <p className="muted" style={{ margin: "0 0 14px 0", fontSize: "12px" }}>
              Completed by Reliance staff after the Stage 1 interview.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px" }}>
              <TextInput label="Referral received" type="date" value={data.referral.referral_received_date} onChange={(v: string) => handleRefChange("referral_received_date", v)} />
              <TextInput label="Referred from" value={data.referral.referred_from} onChange={(v: string) => handleRefChange("referred_from", v)} />
              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", alignSelf: "center" }}>
                <input type="checkbox" checked={!!data.referral.criteria_met} onChange={(e) => handleRefChange("criteria_met", e.target.checked)} />
                Criteria met
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", alignSelf: "center" }}>
                <input type="checkbox" checked={!!data.referral.placement_awarded} onChange={(e) => handleRefChange("placement_awarded", e.target.checked)} />
                Placement awarded
              </label>
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Reason not awarded (if applicable)</label>
                <textarea
                  value={data.referral.reason_not_awarded || ""}
                  onChange={(e) => handleRefChange("reason_not_awarded", e.target.value)}
                  rows={2}
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>
            </div>
          </div>

          {/* Health — GP, physical, mental, self-harm history (booklet page 11). */}
          <div style={{ background: "#fff", padding: "20px", borderRadius: "12px", border: "1px solid #EDE8E1" }}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "15px", color: "var(--navy)" }}>Health</h3>
            <p className="muted" style={{ margin: "0 0 14px 0", fontSize: "12px" }}>
              Everything the support worker needs to keep this tenant safe. Self-harm history flags a Stay-Safe support need in the plan.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <TextInput label="Registered GP (surgery name & address)" value={data.referral.registered_gp} onChange={(v: string) => handleRefChange("registered_gp", v)} />
              <div>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Physical health conditions</label>
                <textarea
                  value={data.referral.physical_health || ""}
                  onChange={(e) => handleRefChange("physical_health", e.target.value)}
                  rows={2}
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Mental health conditions</label>
                <textarea
                  value={data.referral.mental_health || ""}
                  onChange={(e) => handleRefChange("mental_health", e.target.value)}
                  rows={2}
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Self-harm or suicide history</label>
                <textarea
                  value={data.referral.self_harm_history || ""}
                  onChange={(e) => handleRefChange("self_harm_history", e.target.value)}
                  rows={2}
                  placeholder="Dates, methods, triggers — anything the worker needs to know to spot a relapse. Blank = none disclosed."
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>
            </div>
          </div>

          {/* External agency contacts (booklet page 11 bottom). */}
          <div style={{ background: "#F8F4EF", padding: "20px", borderRadius: "12px", border: "1px solid #EDE8E1" }}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "15px", color: "var(--navy)" }}>External agency contacts</h3>
            <p className="muted" style={{ margin: "0 0 14px 0", fontSize: "12px" }}>
              Everyone else on this tenant&apos;s case — name + phone + what they do.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px" }}>
              <TextInput label="Social worker" value={data.referral.social_worker} onChange={(v: string) => handleRefChange("social_worker", v)} />
              <TextInput label="CPN (community psychiatric nurse)" value={data.referral.cpn} onChange={(v: string) => handleRefChange("cpn", v)} />
              <TextInput label="Probation officer" value={data.referral.probation_officer} onChange={(v: string) => handleRefChange("probation_officer", v)} />
              <TextInput label="Psychiatrist" value={data.referral.psychiatrist} onChange={(v: string) => handleRefChange("psychiatrist", v)} />
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Agency contact details (addresses, phones)</label>
                <textarea
                  value={data.referral.agency_contact_details || ""}
                  onChange={(e) => handleRefChange("agency_contact_details", e.target.value)}
                  rows={3}
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>
            </div>
          </div>

          {/* Substance use (booklet page 12). Drugs and alcohol each have
              their own conditional block — the "uses_X" checkbox gates the
              follow-ups. */}
          <div style={{ background: "#fff", padding: "20px", borderRadius: "12px", border: "1px solid #EDE8E1" }}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "15px", color: "var(--navy)" }}>Substance use</h3>
            <p className="muted" style={{ margin: "0 0 14px 0", fontSize: "12px" }}>
              Flags a Stay-Safe / Be-Healthy support need. Drug- or alcohol-worker contacts help the team coordinate.
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", fontWeight: 600 }}>
                <input type="checkbox" checked={!!data.referral.uses_drugs} onChange={(e) => handleRefChange("uses_drugs", e.target.checked)} />
                Uses drugs
              </label>
              {data.referral.uses_drugs && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px", paddingLeft: "22px", borderLeft: "2px solid #E2E8F0" }}>
                  <TextInput label="Drug types" value={data.referral.drug_types} onChange={(v: string) => handleRefChange("drug_types", v)} />
                  <TextInput label="Administration (smoked, injected, etc.)" value={data.referral.drug_administration} onChange={(v: string) => handleRefChange("drug_administration", v)} />
                  <TextInput label="Drug worker (name + phone)" value={data.referral.drug_worker_details} onChange={(v: string) => handleRefChange("drug_worker_details", v)} />
                </div>
              )}

              <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", fontWeight: 600 }}>
                <input type="checkbox" checked={!!data.referral.uses_alcohol} onChange={(e) => handleRefChange("uses_alcohol", e.target.checked)} />
                Uses alcohol
              </label>
              {data.referral.uses_alcohol && (
                <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px", paddingLeft: "22px", borderLeft: "2px solid #E2E8F0" }}>
                  <TextInput label="Frequency (daily, weekly, binges)" value={data.referral.alcohol_frequency} onChange={(v: string) => handleRefChange("alcohol_frequency", v)} />
                  <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px", alignSelf: "center" }}>
                    <input type="checkbox" checked={!!data.referral.alcohol_issue} onChange={(e) => handleRefChange("alcohol_issue", e.target.checked)} />
                    Problem drinker
                  </label>
                  <TextInput label="Alcohol worker (name + phone)" value={data.referral.alcohol_worker_details} onChange={(v: string) => handleRefChange("alcohol_worker_details", v)} />
                </div>
              )}
            </div>
          </div>

          {/* Support Agreement — the paper booklet page 14. Two signatures:
              the tenant and a Reliance support worker. Both captured here. */}
          <div style={{ background: "#FEF2F2", padding: "20px", borderRadius: "12px", border: "1px solid #FCA5A5", breakInside: "avoid" }}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "15px", color: "#991B1B" }}>Support Agreement</h3>
            <p style={{ margin: "0 0 14px 0", fontSize: "12px", color: "#7F1D1D" }}>
              The formal agreement between the tenant and Reliance Social Housing CIC — both parties must sign.
            </p>
            <div style={{ margin: "0 0 16px 0", padding: "14px 16px", background: "#FFFFFF", border: "1px solid #FCA5A5", borderRadius: "10px", fontSize: "13px", lineHeight: 1.55, color: "#334155", whiteSpace: "pre-wrap" }}>
{`I, the tenant, agree to:
• engage with the support plan Reliance and I draw up together;
• attend my agreed key-work sessions and keep the appointments I accept;
• pay my weekly service charge and keep my Housing Benefit claim up to date;
• tell Reliance when my circumstances change (income, health, contacts);
• respect my housemates and keep to the house rules.

Reliance Social Housing CIC agrees to:
• provide the accommodation and support described in my support plan;
• treat my information in line with the Data Protection consent I have signed;
• review my support plan with me at the intervals we agree;
• give me notice and a reason in writing before any formal action.`}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "16px", alignItems: "start" }}>
              <ReadOnly label="Tenant name" value={tenant?.full_name} />
              <ReadOnly label="Date signed" value={data.consents.support_agreement_date || undefined} />
              <div style={{ gridColumn: "1 / -1" }}>
                <DigitalSignaturePad
                  label="Tenant signature"
                  value={data.consents.support_agreement_tenant_signed_by || ""}
                  onChange={(dataUrl: string, dt: string) => {
                    handleConsentChange("support_agreement_tenant_signed_by", dataUrl);
                    if (dataUrl && !data.consents.support_agreement_date) {
                      handleConsentChange("support_agreement_date", dt);
                    }
                  }}
                />
              </div>
              <div style={{ gridColumn: "1 / -1" }}>
                <DigitalSignaturePad
                  label="Reliance worker signature"
                  value={data.consents.support_agreement_staff_signed_by || ""}
                  onChange={(dataUrl: string) => handleConsentChange("support_agreement_staff_signed_by", dataUrl)}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP 3: MISSING PERSON */}
      {step === "missing-person" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          {/* 138 — Rume, 2026-12-10: "the duplication of data not automatically
              being populated, that particular one I want us to fix it now."
              The paper form has Full Name / Address / Mobile / DOB / NINO as
              its first five rows. We already saved every one of those on the
              tenant record one page back. Showing them read-only here, LIVE
              from the tenant record (not from data.missing_person — that path
              was duplicate-state hell: the pack snapshot and the tenant
              could drift). The support worker never re-types what we already
              know; they only enter what the paper form actually needs them
              for (height, shoe size, clothing, build, marks, ethnicity). */}
          <div style={{ background: "#F8F4EF", padding: "20px", borderRadius: "12px", border: "1px solid #EDE8E1" }}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "15px", color: "var(--navy)" }}>Already on file</h3>
            <p className="muted" style={{ margin: "0 0 14px 0", fontSize: "12px" }}>
              From the tenant record — stays in sync if you edit the tenant. Tap <a href={`/tenants/${tenantId}`} style={{ color: "var(--navy)", textDecoration: "underline" }}>Personal details</a> to change or add the photo.
            </p>
            {/* 145 — Rume, 2026-12-10, mid-end-to-end test: "we need to understand
                if that first page is sending data to the second, third, fourth,
                fifth." The photo was the one tenant-record field not yet flowing
                through to this panel. It's especially important on a Missing
                Persons form — the whole point of the form is "if they go
                missing, here's what they look like." Rendered as a sixth tile:
                live from /api/tenants/[id]/photo if set, dashed placeholder
                with an inline link back to Personal details if not. */}
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px" }}>
              <PhotoTile tenantId={tenantId} hasPhoto={Boolean((tenant as { photo_url?: string | null } | undefined)?.photo_url)} />
              <ReadOnly label="Full name" value={tenant?.full_name} />
              <ReadOnly label="Date of birth" value={toDateInput(tenant?.dob)} />
              <ReadOnly label="NINO" value={tenant?.nino} />
              <ReadOnly label="Mobile" value={tenant?.mobile} />
              <ReadOnly label="Address" value={[tenant?.address, tenant?.postcode].filter(Boolean).join(", ") || undefined} fullWidth />
            </div>
          </div>

          <div style={{ background: "#fff", padding: "20px", borderRadius: "12px", border: "1px solid #EDE8E1" }}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "15px", color: "var(--navy)" }}>Physical description</h3>
            <p className="muted" style={{ margin: "0 0 14px 0", fontSize: "12px" }}>
              The missing-person-specific fields. Height in feet/inches is fine (e.g. 5&apos;5&quot;). Shoe size in UK sizing.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px" }}>
              <TextInput label="Height" value={data.missing_person.height} onChange={(v: string) => handleMissingChange("height", v)} />
              <TextInput label="Shoe size (UK)" value={data.missing_person.shoe_size} onChange={(v: string) => handleMissingChange("shoe_size", v)} />
              <TextInput label="Clothing size" value={data.missing_person.clothing_size} onChange={(v: string) => handleMissingChange("clothing_size", v)} />
              <TextInput label="Build (small / medium / large)" value={data.missing_person.build} onChange={(v: string) => handleMissingChange("build", v)} />
              <TextInput label="Hair colour" value={data.missing_person.hair_color} onChange={(v: string) => handleMissingChange("hair_color", v)} />
              <TextInput label="Eye colour" value={data.missing_person.eye_color} onChange={(v: string) => handleMissingChange("eye_color", v)} />
              <TextInput label="Ethnicity" value={data.missing_person.ethnicity} onChange={(v: string) => handleMissingChange("ethnicity", v)} />
              <TextInput label="Skin tone" value={data.missing_person.skin_tone} onChange={(v: string) => handleMissingChange("skin_tone", v)} />
              <TextInput label="Distinguishing marks (tattoos / birthmarks)" value={data.missing_person.distinguishing_marks} onChange={(v: string) => handleMissingChange("distinguishing_marks", v)} />
              <TextInput label="Employment / college details" value={data.missing_person.employment_details} onChange={(v: string) => handleMissingChange("employment_details", v)} />
            </div>
          </div>

          {/* 139 — fields from the paper form's continuation page that the
              UI never had a home for: vehicle, potential risk, next-of-kin
              address, other contacts, and the client signature + date. Paper
              form is now 1-to-1 with the on-screen pack. */}
          <div style={{ background: "#fff", padding: "20px", borderRadius: "12px", border: "1px solid #EDE8E1" }}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "15px", color: "var(--navy)" }}>Risk &amp; vehicle</h3>
            <p className="muted" style={{ margin: "0 0 14px 0", fontSize: "12px" }}>
              Anything that would help the police locate them quickly if they went missing.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: "12px" }}>
              <div>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Potential risk factors</label>
                <textarea
                  value={data.missing_person.potential_risk || ""}
                  onChange={(e) => handleMissingChange("potential_risk", e.target.value)}
                  rows={3}
                  placeholder="e.g. drugs misuse, anxiety, unemployed, no family support"
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>
              <div>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Vehicle details (if any)</label>
                <textarea
                  value={data.missing_person.vehicle_details || ""}
                  onChange={(e) => handleMissingChange("vehicle_details", e.target.value)}
                  rows={2}
                  placeholder="Car / bike / scooter — colour, make, registration if known"
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>
            </div>
          </div>

          <div style={{ background: "#F8F4EF", padding: "20px", borderRadius: "12px", border: "1px solid #EDE8E1" }}>
            <h3 style={{ margin: "0 0 16px 0", fontSize: "15px", color: "var(--navy)" }}>Next of kin &amp; contacts</h3>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "16px" }}>
              <TextInput label="Name" value={data.missing_person.next_of_kin_name} onChange={(v: string) => handleMissingChange("next_of_kin_name", v)} />
              <TextInput label="Relationship" value={data.missing_person.next_of_kin_relationship} onChange={(v: string) => handleMissingChange("next_of_kin_relationship", v)} />

              <div style={{ minWidth: 0 }}>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Contact number</label>
                <div style={{ display: "flex", gap: "8px" }}>
                  <input
                    type="text"
                    value={data.missing_person.next_of_kin_contact || ""}
                    onChange={(e) => handleMissingChange("next_of_kin_contact", e.target.value)}
                    style={{ flex: 1, minWidth: 0, padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box" }}
                  />
                  <button
                    onClick={notifyNextOfKin}
                    style={{ padding: "0 16px", background: "var(--navy)", color: "#fff", border: "none", borderRadius: "8px", fontSize: "12px", fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" }}
                  >
                    Notify via SMS
                  </button>
                </div>
              </div>

              <div style={{ gridColumn: "1 / -1" }}>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Next-of-kin address</label>
                <textarea
                  value={data.missing_person.next_of_kin_address || ""}
                  onChange={(e) => handleMissingChange("next_of_kin_address", e.target.value)}
                  rows={2}
                  placeholder="Full address of the next of kin — the one to visit if they can't be reached by phone"
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>

              <div style={{ gridColumn: "1 / -1" }}>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Any other relevant contacts</label>
                <textarea
                  value={data.missing_person.other_contacts || ""}
                  onChange={(e) => handleMissingChange("other_contacts", e.target.value)}
                  rows={2}
                  placeholder="Friends, probation officer, social worker, employer — name + phone, one per line"
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>

              <div style={{ gridColumn: "1 / -1" }}>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Likely destinations</label>
                <textarea
                  value={data.missing_person.likely_destinations || ""}
                  onChange={(e) => handleMissingChange("likely_destinations", e.target.value)}
                  rows={2}
                  placeholder="Places they might go if they walked out — mosque, a particular park, a friend's house in another city"
                  style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box", resize: "vertical" }}
                />
              </div>
            </div>
          </div>

          {/* 139 — client sign-off at the bottom of the paper form.
              Name is read-only from the tenant (never retyped); the signature
              uses the existing DigitalSignaturePad so it lands as a data-URL
              PNG; date auto-stamps when the signature is captured. */}
          <div style={{ background: "#fff", padding: "20px", borderRadius: "12px", border: "1px solid #EDE8E1" }}>
            <h3 style={{ margin: "0 0 4px 0", fontSize: "15px", color: "var(--navy)" }}>Tenant sign-off</h3>
            <p className="muted" style={{ margin: "0 0 14px 0", fontSize: "12px" }}>
              Reliance requires the client to sign and date this form. Date stamps the moment they sign.
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: "16px", alignItems: "start" }}>
              <ReadOnly label="Name" value={tenant?.full_name} />
              <ReadOnly label="Date signed" value={data.missing_person.signed_date || undefined} />
              <div style={{ gridColumn: "1 / -1" }}>
                <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Signature</label>
                <DigitalSignaturePad
                  value={data.missing_person.signed_by || ""}
                  onChange={(dataUrl: string) => {
                    handleMissingChange("signed_by", dataUrl);
                    if (dataUrl && !data.missing_person.signed_date) {
                      handleMissingChange("signed_date", new Date().toISOString().slice(0, 10));
                    }
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* STEP 4: CONSENTS */}
      {step === "consents" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          <ConsentBox
            title="Data Protection & Confidentiality (Service User Consent Form, page 7)"
            description="GDPR-aligned consent for Reliance to hold and process your personal information to deliver supported-housing services."
            fullStatement={`I understand that Reliance Social Housing CIC will collect, store and process personal information about me (including my name, date of birth, National Insurance number, contact details, next-of-kin contacts, benefits status, support needs, and records of support sessions and incidents) so that they can:
• provide my accommodation and the support service I have agreed to receive;
• meet their legal and regulatory obligations as a supported-housing provider;
• communicate on my behalf with Housing Benefit, the DWP, my GP, my probation officer, social services and any other agency involved in my care — but only where this is necessary for my support and I have agreed to it in advance;
• keep me and the people around me safe.

I understand that my information will be kept securely and only shared with people who need it to deliver my support, and that I can ask to see what is held about me or ask for it to be corrected at any time.

By signing below, I confirm that I have read and understood the above, and I give my consent on the terms set out.`}
            tenantName={tenant?.full_name}
            signedBy={data.consents.data_protection_signed_by}
            date={data.consents.data_protection_date}
            onChange={(sign: string, dt: string) => { handleConsentChange("data_protection_signed_by", sign); handleConsentChange("data_protection_date", dt); }}
          />
          <ConsentBox
            title="BCC Housing Benefit Consent (CRITICAL)"
            description="Birmingham City Council need written consent to discuss your Housing Benefit with Reliance and to check internally with DWP."
            fullStatement={`I give my full consent to Birmingham City Council to:
• check internally with the Department for Work and Pensions (DWP) about any benefits I am entitled to or claiming; and
• discuss all matters relating to my Housing Benefit claim with Reliance Social Housing CIC, including any decisions, payments, suspensions or overpayments.

I understand that without this consent Reliance cannot chase payments on my behalf, and my rent may fall into arrears while issues are sorted out.`}
            tenantName={tenant?.full_name}
            signedBy={data.consents.bcc_housing_benefit_consent_signed_by}
            date={data.consents.bcc_housing_benefit_consent_date}
            onChange={(sign: string, dt: string) => { handleConsentChange("bcc_housing_benefit_consent_signed_by", sign); handleConsentChange("bcc_housing_benefit_consent_date", dt); }}
            critical
          />
          <ConsentBox
            title="Service Charge Agreement"
            description="The weekly service charge covers support, utilities and shared facilities."
            fullStatement={`I agree to pay the service charge shown below each week for as long as I live in the accommodation provided by Reliance Social Housing CIC.

I understand that:
• the service charge covers my support service, utilities and shared facilities (not my rent, which is covered by Housing Benefit);
• non-payment may put my place at risk;
• the amount may be reviewed, and any change will be notified to me in writing before it takes effect.`}
            tenantName={tenant?.full_name}
            amount={data.consents.service_charge_amount || "25.00"}
            onAmountChange={(amt: string) => handleConsentChange("service_charge_amount", amt)}
            signedBy={data.consents.service_charge_agreement_signed_by}
            date={data.consents.service_charge_agreement_date}
            onChange={(sign: string, dt: string) => { handleConsentChange("service_charge_agreement_signed_by", sign); handleConsentChange("service_charge_agreement_date", dt); }}
          />
          <ConsentBox
            title="Fire Evacuation Policy"
            description="You must know what to do if the fire alarm sounds — and acknowledge the procedure in writing."
            fullStatement={`I confirm that I have been shown and have understood the fire evacuation procedure for my accommodation, including:
• where the fire exits are;
• where the designated assembly point is;
• that I must leave the building immediately when the alarm sounds, without stopping to collect belongings;
• that I must not re-enter the building until a member of Reliance staff or the fire service tells me it is safe to do so.

I understand that keeping to this procedure is a condition of my occupancy.`}
            tenantName={tenant?.full_name}
            signedBy={data.consents.fire_evacuation_signed_by}
            date={data.consents.fire_evacuation_date}
            onChange={(sign: string, dt: string) => { handleConsentChange("fire_evacuation_signed_by", sign); handleConsentChange("fire_evacuation_date", dt); }}
          />
        </div>
      )}

      {/* STEP 6: LICENCES & AUTHORISATION — four Sign-up pack slots that
          were PDF-only until commit 153. Each is now a digital form with
          auto-populate + e-signature, mirroring the consents pattern. */}
      {step === "licences" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          <ConsentBox
            title="Excluded Licence Agreement (file section 1, slot 6)"
            description="The base occupancy contract — an excluded licence, not an AST. Terminates on notice without a court order."
            fullStatement={`EXCLUDED LICENCE AGREEMENT

I, the licensee named below, agree to occupy the accommodation provided by Reliance Social Housing CIC under the following terms:

1. This is an excluded licence. I acknowledge that I am not a tenant and that this accommodation is provided as part of a supported-housing service, not as a self-contained letting.
2. I will pay the weekly service charge shown below, and my rent will be met by Housing Benefit paid directly to Reliance.
3. I will keep to the house rules and the fire-evacuation procedure I have already signed for.
4. Reliance may terminate this licence by giving me reasonable notice in writing, without needing a court order, if I breach these terms or if I cease to need supported-housing services.
5. I agree to engage with the support plan Reliance and I draw up together.

I confirm that these terms have been explained to me in a way I understand, and I agree to be bound by them.`}
            tenantName={tenant?.full_name}
            amount={(data.licences ?? {}).excluded_licence_weekly_charge || ""}
            onAmountChange={(amt: string) => handleLicenceChange("excluded_licence_weekly_charge", amt)}
            signedBy={(data.licences ?? {}).excluded_licence_signed_by}
            date={(data.licences ?? {}).excluded_licence_date}
            onChange={(sign: string, dt: string) => { handleLicenceChange("excluded_licence_signed_by", sign); handleLicenceChange("excluded_licence_date", dt); }}
            critical
          />

          <ConsentBox
            title="New Extended Licence Agreement (file section 1, slot 7)"
            description="Issued when the tenant progresses past the initial excluded-licence period. Same terms, longer notice."
            fullStatement={`NEW EXTENDED LICENCE AGREEMENT

I, the licensee named below, acknowledge that I have progressed past the initial Excluded Licence period with Reliance Social Housing CIC and that this Extended Licence replaces my previous Excluded Licence from the date of signing.

The terms of my Excluded Licence continue to apply, with the following changes:
• Reliance will give me no less than four weeks' notice in writing if it intends to terminate this licence (except in cases of serious breach, where the original Excluded Licence notice applies).
• Both parties will review my support needs and the fit of this placement at every quarterly Support Plan Review.

I confirm that I have read, understood and agreed to the above, and I remain bound by the fire-evacuation procedure, the service charge, and every consent I have previously signed.`}
            tenantName={tenant?.full_name}
            signedBy={(data.licences ?? {}).extended_licence_signed_by}
            date={(data.licences ?? {}).extended_licence_date}
            onChange={(sign: string, dt: string) => { handleLicenceChange("extended_licence_signed_by", sign); handleLicenceChange("extended_licence_date", dt); }}
          />

          <ConsentBox
            title="Authorisation Form (file section 1, slot 8)"
            description="Authorises Reliance to act on your behalf with named agencies — BCC Housing Benefit, DWP, GP, probation, social services."
            fullStatement={`AUTHORISATION

I authorise Reliance Social Housing CIC to act on my behalf with the agencies listed below — specifically to:
• make, chase and progress enquiries about my Housing Benefit, Universal Credit and other DWP claims;
• speak to my GP surgery, hospital or mental-health service about appointments, prescriptions and welfare where this is necessary for my support;
• liaise with my probation officer, social worker or care coordinator where this is necessary for my support;
• receive post addressed to me at my current accommodation.

I understand that this authorisation lasts for as long as I am in supported accommodation with Reliance, and that I can withdraw it in writing at any time.`}
            tenantName={tenant?.full_name}
            signedBy={(data.licences ?? {}).authorisation_signed_by}
            date={(data.licences ?? {}).authorisation_date}
            onChange={(sign: string, dt: string) => { handleLicenceChange("authorisation_signed_by", sign); handleLicenceChange("authorisation_date", dt); }}
          >
            {/* Named agencies list — free text, under the full statement. */}
            <div style={{ marginTop: "-6px", marginBottom: "16px" }}>
              <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Named agencies (one per line)</label>
              <textarea
                value={(data.licences ?? {}).authorisation_agencies || ""}
                onChange={(e) => handleLicenceChange("authorisation_agencies", e.target.value)}
                rows={3}
                placeholder="e.g. Birmingham City Council Housing Benefit, DWP, GP Surgery name, Probation officer name, social worker name"
                style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box", resize: "vertical" }}
              />
            </div>
          </ConsentBox>

          <ConsentBox
            title="Licence Key Facts (file section 1, slot 10)"
            description="The statutory key-facts summary of the Excluded Licence — what the tenant is agreeing to in plain language."
            fullStatement={`LICENCE KEY FACTS

Before you sign your Excluded Licence, please read and confirm the following key facts:

• Your accommodation is provided under an EXCLUDED LICENCE, not an Assured Shorthold Tenancy. You are a licensee, not a tenant.
• Reliance can end your licence by giving you reasonable notice in writing. A court order is not required for an excluded licence.
• You must keep to the fire-evacuation procedure, the house rules, your support plan, and your service charge payment.
• Your rent (housing costs) is met by Housing Benefit paid directly to Reliance. You must keep your HB claim live.
• You pay a weekly service charge to Reliance for support, utilities and shared facilities. Non-payment can end your licence.
• You will have a named support worker and a written support plan, reviewed at least every three months.
• Information about you is kept in line with the Data Protection consent you have signed. You can see what is held about you at any time.
• You can complain to Reliance in writing. If you are not satisfied with the response, you can escalate to the Housing Ombudsman.

By signing below, I confirm I have read and understood these key facts.`}
            tenantName={tenant?.full_name}
            signedBy={(data.licences ?? {}).key_facts_signed_by}
            date={(data.licences ?? {}).key_facts_date}
            onChange={(sign: string, dt: string) => { handleLicenceChange("key_facts_signed_by", sign); handleLicenceChange("key_facts_date", dt); }}
          />
        </div>
      )}

      {/* 157 — soft advisory panel for the three critical-revenue sign-offs
          that used to hard-block the save. Now purely informational so
          a staff member can save work on any section without finishing
          every other one first. Dismissible for the session. */}
      {missing.length > 0 && !advisoryDismissed && (
        <div
          style={{
            marginTop: "10px",
            padding: "12px 14px",
            borderRadius: "10px",
            background: "#FFFBEB",
            border: "1px solid #FDE68A",
            color: "#78350F",
            fontSize: "13px",
            display: "flex",
            alignItems: "center",
            gap: "12px",
            flexWrap: "wrap",
          }}
        >
          <span style={{ flex: 1, minWidth: 0 }}>
            <b>{missing.length} required item{missing.length === 1 ? "" : "s"} still outstanding:</b>{" "}
            {missing.join(", ")}
          </span>
          <button
            type="button"
            onClick={() => setAdvisoryDismissed(true)}
            style={{
              background: "transparent",
              border: "1px solid #FDE68A",
              color: "#78350F",
              padding: "6px 12px",
              borderRadius: "8px",
              fontSize: "12px",
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* FOOTER */}
      <div style={{ display: "flex", alignItems: "center", gap: "14px", marginTop: "10px", borderTop: "2px solid #EDE8E1", paddingTop: "20px", flexWrap: "wrap" }}>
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
          {saving ? "Saving…" : "Save Reliance Pack"}
        </button>

        {/* 157 — linear wizard "Next step" button. Enabled only after a
            successful save on the current step. Updates ?step= in the URL
            so a page reload lands on the next step. Hidden on the
            dashboard step (that one's a tracker, not a form — advancing
            from it has no meaning). From the last step (licences) it
            cycles back to the dashboard. */}
        {step !== "dashboard" && (
          <button
            type="button"
            onClick={() => {
              const params = new URLSearchParams(searchParams?.toString() ?? "");
              params.set("step", nextStep);
              if (pathname) router.replace(`${pathname}?${params.toString()}`);
              setStep(nextStep);
            }}
            disabled={!canAdvance}
            onMouseEnter={(e) => { if (canAdvance) e.currentTarget.style.background = "#E8A84C"; }}
            onMouseLeave={(e) => { if (canAdvance) e.currentTarget.style.background = "#fff"; }}
            style={{
              minHeight: "48px",
              padding: "0 24px",
              borderRadius: "8px",
              border: "1px solid var(--navy)",
              background: "#fff",
              color: "var(--navy)",
              fontWeight: 700,
              fontSize: "13px",
              cursor: canAdvance ? "pointer" : "not-allowed",
              opacity: canAdvance ? 1 : 0.5,
              transition: "background 150ms",
            }}
          >
            Next step: {STEP_LABELS[nextStep]} &rarr;
          </button>
        )}

        <button
          onClick={handlePrint}
          style={{
            minHeight: "48px",
            padding: "0 24px",
            borderRadius: "8px",
            border: "1px solid var(--navy)",
            background: "#fff",
            color: "var(--navy)",
            fontWeight: 700,
            fontSize: "13px",
            cursor: "pointer",
            display: "flex",
            alignItems: "center",
            gap: "8px"
          }}
        >
          🖨️ Print Full Signup Pack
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

function TextInput({ label, value, onChange, type = "text" }: any) {
  return (
    <div style={{ minWidth: 0 }}>
      <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>{label}</label>
      <input
        type={type}
        value={value || ""}
        onChange={(e) => onChange(e.target.value)}
        style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box" }}
      />
    </div>
  );
}

// 153 — single-select for the diversity / Stage-1 enums. Native <select>
// keeps the paper-form correspondence obvious and is keyboard-friendly on
// mobile (iOS/Android show the native wheel).
function SelectInput({ label, value, options, onChange }: { label: string; value: string | undefined; options: readonly string[]; onChange: (v: string) => void }) {
  return (
    <div style={{ minWidth: 0 }}>
      <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>{label}</label>
      <select
        value={value || ""}
        onChange={(e) => onChange(e.target.value)}
        style={{ width: "100%", padding: "10px", borderRadius: "8px", border: "1px solid #D9D2C7", fontSize: "13px", boxSizing: "border-box", background: "#fff" }}
      >
        <option value="">— select —</option>
        {options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
      </select>
    </div>
  );
}

// 145 — photo tile for the "Already on file" panel. Uses an unoptimised
// img (not next/image) because the /api/tenants/[id]/photo route serves
// authenticated bytes and we want the browser's credentials attached. The
// dashed empty state matches ReadOnly so the two feel like one grid.
function PhotoTile({ tenantId, hasPhoto }: { tenantId: string; hasPhoto: boolean }) {
  return (
    <div style={{ gridRow: "span 2", minWidth: 0 }}>
      <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Photo</label>
      {hasPhoto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={`/api/tenants/${tenantId}/photo`}
          alt="Tenant photo"
          style={{
            width: "100%",
            maxWidth: 160,
            aspectRatio: "1 / 1",
            objectFit: "cover",
            borderRadius: 12,
            border: "1px solid #D9D2C7",
            background: "#FFFFFF",
            display: "block",
          }}
        />
      ) : (
        <div
          style={{
            maxWidth: 160,
            aspectRatio: "1 / 1",
            borderRadius: 12,
            border: "1px dashed #D9D2C7",
            background: "#FFFFFF",
            color: "#7A8499",
            fontSize: 12,
            display: "grid",
            placeItems: "center",
            textAlign: "center",
            padding: 12,
            lineHeight: 1.35,
          }}
        >
          No photo yet — add one on <a href={`/tenants/${tenantId}`} style={{ color: "var(--navy)", textDecoration: "underline" }}>Personal details</a>
        </div>
      )}
    </div>
  );
}

// 138 — read-only field that pulls LIVE from the canonical tenant record,
// never from a form snapshot. A dash renders when the field is blank so a
// support worker sees the gap and knows to go edit the tenant page.
function ReadOnly({ label, value, fullWidth }: { label: string; value: string | null | undefined; fullWidth?: boolean }) {
  return (
    <div style={{ gridColumn: fullWidth ? "1 / -1" : undefined, minWidth: 0 }}>
      <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>{label}</label>
      <div
        style={{
          padding: "10px",
          borderRadius: "8px",
          border: "1px dashed #D9D2C7",
          background: "#FFFFFF",
          fontSize: "13px",
          color: value ? "var(--navy)" : "#7A8499",
          minHeight: "38px",
          boxSizing: "border-box",
          wordBreak: "break-word",
        }}
      >
        {value || "— not on the tenant record yet"}
      </div>
    </div>
  );
}

// 140 — Rume, 2026-12-10: "the whole 'I consent' type of agreement
// communication before they sign. There should also be a space for name and
// a space for date." The old box showed only a one-line description and a
// signature pad; the tenant's name wasn't a labelled field, the date wasn't
// a visible field, and the full statement the tenant reads before signing
// had nowhere to live. Now:
//   · Full statement text block (bordered, scannable) renders the agreement
//     the tenant must read. Falls back to `description` if `fullStatement`
//     isn't supplied yet — real Reliance legal wording slots in per-consent
//     as we get it, no code change.
//   · Name is a read-only tile pulled LIVE from the tenant record (same rule
//     as the Missing Person step in 138). Never retyped.
//   · Date is a read-only tile that auto-stamps the moment the signature is
//     captured. Visible proof of when consent was given.
//   · Signature pad unchanged — DigitalSignaturePad, data-URL PNG.
function ConsentBox({
  title,
  description,
  fullStatement,
  amount,
  onAmountChange,
  signedBy,
  date,
  onChange,
  critical,
  tenantName,
  children,
}: any) {
  return (
    <div style={{ background: critical ? "#FEF2F2" : "#F8FAFC", border: `1px solid ${critical ? "#FCA5A5" : "#E2E8F0"}`, borderRadius: "12px", padding: "20px", breakInside: "avoid" }}>
      <h4 style={{ margin: "0 0 8px 0", color: critical ? "#991B1B" : "var(--navy)", fontSize: "14px", fontWeight: 700 }}>{title}</h4>
      <p style={{ margin: "0 0 14px 0", fontSize: "13px", color: critical ? "#7F1D1D" : "#64748B" }}>{description}</p>

      {/* The full "I consent" statement the tenant reads before signing.
          Bordered block so it reads as "the agreement itself", not body copy. */}
      <div
        style={{
          margin: "0 0 16px 0",
          padding: "14px 16px",
          background: "#FFFFFF",
          border: "1px solid #E2E8F0",
          borderRadius: "10px",
          fontSize: "13px",
          lineHeight: 1.55,
          color: "#334155",
          whiteSpace: "pre-wrap",
        }}
      >
        {fullStatement || description}
      </div>

      {amount !== undefined && (
        <div style={{ marginBottom: "16px" }}>
          <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px" }}>Agreed amount (£/week)</label>
          <input
            type="number"
            value={amount}
            onChange={(e) => onAmountChange && onAmountChange(e.target.value)}
            style={{ width: "150px", padding: "10px", borderRadius: "8px", border: "1px solid #CBD5E1", fontSize: "13px" }}
          />
        </div>
      )}

      {children}

      {/* Name + Date + Signature laid out like the paper form:
          Name and Date auto-fill, support worker only captures the signature. */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: "12px", alignItems: "start" }}>
        <ReadOnly label="Name" value={tenantName} />
        <ReadOnly label="Date signed" value={date || undefined} />
        <div style={{ gridColumn: "1 / -1" }}>
          <DigitalSignaturePad
            label="Client signature (draw below)"
            value={signedBy}
            onChange={(b64: string, dt: string) => onChange(b64, dt)}
          />
        </div>
      </div>
    </div>
  );
}
