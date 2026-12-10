"use client";

import { useEffect, useState, useCallback } from "react";
import { useSearchParams } from "next/navigation";
import { CanonicalTenant, ReliancePack } from "@tenant-hub/validation";
import { DigitalSignaturePad } from "../form/DigitalSignaturePad";
import { toDateInput } from "../../lib/date-input";
import { toast } from "../../lib/toast";

// The tabs inside the Reliance Intake wizard
type Step = "dashboard" | "referral" | "missing-person" | "consents";
const STEPS: readonly Step[] = ["dashboard", "referral", "missing-person", "consents"];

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
  const initialStep: Step = (() => {
    const q = searchParams?.get("step");
    return q && (STEPS as readonly string[]).includes(q) ? (q as Step) : "dashboard";
  })();
  const [step, setStep] = useState<Step>(initialStep);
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
          consents: {}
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
    
    // Validate required fields (Simplified check)
    const missing = [];
    if (!data.consents?.bcc_housing_benefit_consent_signed_by) missing.push("BCC Housing Benefit Consent");
    if (!data.consents?.service_charge_agreement_signed_by) missing.push("Service Charge Agreement");
    if (!data.missing_person?.next_of_kin_name) missing.push("Next of Kin Name");
    
    if (missing.length > 0) {
      // 127: validation gaps are now a toast, not a blocking alert. The panel
      // was the only form left that interrupted the thought with an OS alert.
      toast.err(`Missing required sections: ${missing.join(", ")}`);
      setSaving(false);
      return;
    }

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
          { id: "consents", label: "Consents & Policies" }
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

      {/* STEP 2: REFERRAL / INITIAL ASSESSMENT */}
      {step === "referral" && (
        <div style={{ display: "flex", flexDirection: "column", gap: "20px" }}>
          <div style={{ background: "#F8F4EF", padding: "20px", borderRadius: "12px", border: "1px solid #EDE8E1" }}>
            <h3 style={{ margin: "0 0 16px 0", fontSize: "15px", color: "var(--navy)" }}>Personal Details (Auto-Populated)</h3>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "16px" }}>
              <TextInput label="First Name" value={data.referral.first_name} onChange={(v: string) => handleRefChange("first_name", v)} />
              <TextInput label="Surname" value={data.referral.surname} onChange={(v: string) => handleRefChange("surname", v)} />
              <TextInput label="NINO" value={data.referral.nino} onChange={(v: string) => handleRefChange("nino", v)} />
              <TextInput label="Date of Birth" type="date" value={data.referral.dob} onChange={(v: string) => handleRefChange("dob", v)} />
              <TextInput label="Mobile" value={data.referral.mobile_no} onChange={(v: string) => handleRefChange("mobile_no", v)} />
            </div>
          </div>

          <div style={{ background: "#fff", padding: "20px", borderRadius: "12px", border: "1px solid #EDE8E1" }}>
            <h3 style={{ margin: "0 0 16px 0", fontSize: "15px", color: "var(--navy)" }}>Physical & Mental Health</h3>
            <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
              <TextInput label="Registered GP" value={data.referral.registered_gp} onChange={(v: string) => handleRefChange("registered_gp", v)} />
              <TextInput label="Physical Health Conditions" value={data.referral.physical_health} onChange={(v: string) => handleRefChange("physical_health", v)} />
              <TextInput label="Mental Health Conditions" value={data.referral.mental_health} onChange={(v: string) => handleRefChange("mental_health", v)} />
              <TextInput label="Prescribed Medication" value={data.referral.medication} onChange={(v: string) => handleRefChange("medication", v)} />
              
              <div style={{ marginTop: "10px" }}>
                <label style={{ display: "block", fontSize: "12px", fontWeight: 600, color: "var(--navy)", marginBottom: "8px" }}>Substance Use</label>
                <div style={{ display: "flex", gap: "20px" }}>
                  <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
                    <input type="checkbox" checked={data.referral.uses_drugs} onChange={(e) => handleRefChange("uses_drugs", e.target.checked)} />
                    Uses Drugs
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: "8px", fontSize: "13px" }}>
                    <input type="checkbox" checked={data.referral.uses_alcohol} onChange={(e) => handleRefChange("uses_alcohol", e.target.checked)} />
                    Uses Alcohol
                  </label>
                </div>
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

      {/* FOOTER */}
      <div style={{ display: "flex", alignItems: "center", gap: "14px", marginTop: "10px", borderTop: "2px solid #EDE8E1", paddingTop: "20px" }}>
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
    <div>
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
