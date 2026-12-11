/**
 * 152 — Printable Sign-up Pack dossier. Rume, 2026-12-10: "Forget [the
 * support plan print]. Do the sign-up pack. This is important. Print the
 * sign-up pack. Sign-up pack needs to be [printable]. He needs to sign
 * all the pages."
 *
 * The paper Reliance booklet has a specific order: Support checklist →
 * Personal details → Missing person → the four consents (data protection,
 * BCC housing benefit, service charge, fire evacuation) → Referral/Initial
 * Assessment → final sign-off. Each page is its own printable sheet with
 * a signature block at the bottom so the client signs page-by-page.
 *
 * Replaces the earlier skeletal /tenants/[id]/print that only rendered a
 * personal-details grid + whatever custom forms were present. That version
 * was not what staff hand a client to sign; this one is.
 *
 * Rendered pages all pageBreakAfter: always so the browser's print dialog
 * produces one physical page per section — the client signs each separately.
 */
"use client";

import { useEffect, useState, useCallback, type CSSProperties } from "react";
import { useParams } from "next/navigation";
import type { CanonicalTenant, ReliancePack } from "@tenant-hub/validation";
import { useAuth } from "../../../../../contexts/AuthContext";

export default function PrintDossierPage() {
  const { id } = useParams<{ id: string }>();
  const { profile } = useAuth();
  const [tenant, setTenant] = useState<CanonicalTenant | null>(null);
  const [pack, setPack] = useState<ReliancePack | null>(null);
  const [latestHash, setLatestHash] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const [tRes, fRes, aRes] = await Promise.all([
      fetch(`/api/tenants/${id}`, { cache: "no-store" }),
      fetch(`/api/tenants/${id}/forms`, { cache: "no-store" }),
      fetch(`/api/audit-logs?tenant=${id}&limit=1`, { cache: "no-store" }),
    ]);
    if (tRes.ok) setTenant(await tRes.json());
    if (fRes.ok) {
      const forms = await fRes.json() as Array<{ template_id?: string; data?: unknown }>;
      const match = forms.find((f) => f.template_id === "reliance-intake-pack");
      if (match?.data) setPack(match.data as ReliancePack);
    }
    if (aRes.ok) {
      const a = await aRes.json();
      if (Array.isArray(a) && a[0]?.blockchain_hash) setLatestHash(a[0].blockchain_hash);
    }
    setLoading(false);
  }, [id]);

  useEffect(() => { void load(); }, [load]);

  if (loading) return <div style={{ padding: 40, fontFamily: "Sora, system-ui, sans-serif" }}>Generating Sign-up pack…</div>;
  if (!tenant) return <div style={{ padding: 40, fontFamily: "Sora, system-ui, sans-serif", color: "#991B1B" }}>Tenant not found.</div>;

  const today = new Date().toLocaleDateString("en-GB");
  const addressLine = [tenant.address, tenant.postcode].filter(Boolean).join(", ") || "—";
  const kinLine = (tenant as { nok_name?: string | null; nok_phone?: string | null }).nok_name
    ? `${(tenant as { nok_name?: string | null }).nok_name}${(tenant as { nok_phone?: string | null }).nok_phone ? ` · ${(tenant as { nok_phone?: string | null }).nok_phone}` : ""}`
    : "—";

  return (
    <main style={page}>
      {/* On-screen only: Print / Close buttons. Hidden in print. */}
      <div className="no-print" style={{ display: "flex", gap: 10, margin: "0 0 20px 0", padding: "16px 28px", background: "#F8F4EF", borderBottom: "1px solid #EDE8E1" }}>
        <button onClick={() => window.print()} style={{ padding: "10px 16px", background: "#0F1C2E", color: "#fff", border: "none", borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: "pointer" }}>
          🖨 Print / save as PDF
        </button>
        <button onClick={() => window.close()} style={{ padding: "10px 16px", background: "#fff", color: "#0F1C2E", border: "1px solid #0F1C2E", borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
          Close tab
        </button>
        <span style={{ fontSize: 12, color: "#64748B", alignSelf: "center" }}>
          Each section below prints on its own page — the client signs each page.
        </span>
      </div>

      {/* === PAGE 1 — COVER + CHECKLIST ============================ */}
      <section style={sheet}>
        <Letterhead title="Reliance Social Housing · Sign-up pack" subtitle={tenant.full_name} dateLabel="Issued" dateValue={today} />
        <div style={{ display: "flex", gap: 20, marginTop: 24 }}>
          <Photo tenantId={id} hasPhoto={Boolean((tenant as { photo_url?: string | null }).photo_url)} />
          <div style={{ flex: 1, fontSize: 13, lineHeight: 1.65 }}>
            <KV label="Full name" value={tenant.full_name ?? "—"} />
            <KV label="Date of birth" value={tenant.dob ?? "—"} />
            <KV label="NINO" value={tenant.nino ?? "—"} />
            <KV label="Mobile" value={tenant.mobile ?? "—"} />
            <KV label="Address" value={addressLine} />
            {tenant.room_number && <KV label="Room" value={tenant.room_number} />}
          </div>
        </div>

        <h2 style={h2}>What&apos;s in this pack</h2>
        <ol style={{ margin: 0, paddingLeft: 20, fontSize: 13, lineHeight: 1.8 }}>
          <li>Personal details — confirmed by the tenant</li>
          <li>Missing person form — kept for emergency use</li>
          <li>Data Protection &amp; Confidentiality consent</li>
          <li>BCC Housing Benefit consent</li>
          <li>Weekly Service Charge agreement</li>
          <li>Fire Evacuation Policy acknowledgement</li>
          <li>Final tenant sign-off for the whole pack</li>
        </ol>

        <p style={{ fontSize: 11, color: "#64748B", marginTop: 20, lineHeight: 1.5 }}>
          The tenant signs each page separately. Keep the signed copy on file; the digital versions are stored in Tenant Hub against this tenant&apos;s record.
        </p>

        <PageFooter n={1} total={7} />
      </section>

      {/* === PAGE 2 — PERSONAL DETAILS ============================= */}
      <section style={sheet}>
        <Letterhead title="Personal details" subtitle={tenant.full_name} dateLabel="Date" dateValue={today} />
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16, fontSize: 13, marginTop: 20 }}>
          <KV label="Title" value={(tenant as { title?: string | null }).title ?? "—"} />
          <KV label="Full name" value={tenant.full_name ?? "—"} />
          <KV label="Date of birth" value={tenant.dob ?? "—"} />
          <KV label="National Insurance No." value={tenant.nino ?? "—"} />
          <KV label="Nationality" value={(tenant as { nationality?: string | null }).nationality ?? "—"} />
          <KV label="Mobile" value={tenant.mobile ?? "—"} />
          <KV label="Email" value={tenant.email ?? "—"} fullWidth />
          <KV label="Address" value={addressLine} fullWidth />
          <KV label="Languages" value={(tenant as { languages?: string | null }).languages ?? "—"} />
          <KV label="Moved in" value={(tenant as { moved_in?: string | null }).moved_in ?? "—"} />
          <KV label="Benefit type" value={(tenant as { benefit_type?: string | null }).benefit_type ?? "—"} />
          <KV label="Benefit amount" value={String((tenant as { benefit_amount?: number | string | null }).benefit_amount ?? "—")} />
          <KV label="Next of kin" value={kinLine} fullWidth />
          <KV label="GP / Doctor" value={(tenant as { doctor?: string | null }).doctor ?? "—"} fullWidth />
        </div>
        <SignBox label="Tenant confirms these details are correct" name={tenant.full_name ?? "—"} dateLabel="Date signed" />
        <PageFooter n={2} total={7} />
      </section>

      {/* === PAGE 3 — MISSING PERSON =============================== */}
      <section style={sheet}>
        <Letterhead title="Missing person form" subtitle={tenant.full_name} dateLabel="Date" dateValue={today} />
        <p style={{ fontSize: 11, color: "#64748B", margin: "8px 0 16px 0", lineHeight: 1.5 }}>
          As a service provider Reliance has a duty to act if we have not been able to establish contact for a period of time. These details help the police locate you quickly if needed.
        </p>

        <h3 style={h3}>Who they are</h3>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, fontSize: 13 }}>
          <KV label="Full name" value={tenant.full_name ?? "—"} />
          <KV label="DOB" value={tenant.dob ?? "—"} />
          <KV label="NINO" value={tenant.nino ?? "—"} />
          <KV label="Mobile" value={tenant.mobile ?? "—"} />
          <KV label="Address" value={addressLine} fullWidth />
        </div>

        <h3 style={h3}>Physical description</h3>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10, fontSize: 13 }}>
          <KV label="Height" value={pack?.missing_person?.height ?? "—"} />
          <KV label="Shoe size" value={pack?.missing_person?.shoe_size ?? "—"} />
          <KV label="Clothing size" value={pack?.missing_person?.clothing_size ?? "—"} />
          <KV label="Build" value={pack?.missing_person?.build ?? "—"} />
          <KV label="Hair" value={pack?.missing_person?.hair_color ?? "—"} />
          <KV label="Eye" value={pack?.missing_person?.eye_color ?? "—"} />
          <KV label="Ethnicity" value={pack?.missing_person?.ethnicity ?? "—"} />
          <KV label="Skin tone" value={pack?.missing_person?.skin_tone ?? "—"} />
          <KV label="Marks" value={pack?.missing_person?.distinguishing_marks ?? "—"} />
        </div>

        <h3 style={h3}>Risk &amp; vehicle</h3>
        <KV label="Potential risk" value={pack?.missing_person?.potential_risk ?? "—"} fullWidth multiline />
        <KV label="Vehicle" value={pack?.missing_person?.vehicle_details ?? "—"} fullWidth multiline />

        <h3 style={h3}>Next of kin &amp; other contacts</h3>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, fontSize: 13 }}>
          <KV label="Name" value={pack?.missing_person?.next_of_kin_name ?? "—"} />
          <KV label="Relationship" value={pack?.missing_person?.next_of_kin_relationship ?? "—"} />
          <KV label="Contact" value={pack?.missing_person?.next_of_kin_contact ?? "—"} />
          <KV label="Address" value={pack?.missing_person?.next_of_kin_address ?? "—"} fullWidth />
        </div>
        <KV label="Other contacts" value={pack?.missing_person?.other_contacts ?? "—"} fullWidth multiline />
        <KV label="Likely destinations" value={pack?.missing_person?.likely_destinations ?? "—"} fullWidth multiline />

        <SignBox label="Tenant signature" name={tenant.full_name ?? "—"} image={pack?.missing_person?.signed_by} date={pack?.missing_person?.signed_date} dateLabel="Date signed" />
        <PageFooter n={3} total={7} />
      </section>

      {/* === PAGE 4 — DATA PROTECTION & CONFIDENTIALITY =========== */}
      <ConsentPage
        page={4} total={7} today={today} tenantName={tenant.full_name ?? "—"}
        title="Data Protection &amp; Confidentiality"
        statement={DATA_PROTECTION_TEXT}
        signedBy={pack?.consents?.data_protection_signed_by}
        signedDate={pack?.consents?.data_protection_date}
      />

      {/* === PAGE 5 — BCC HOUSING BENEFIT CONSENT ================== */}
      <ConsentPage
        page={5} total={7} today={today} tenantName={tenant.full_name ?? "—"}
        title="Birmingham City Council · Housing Benefit consent"
        statement={BCC_HB_TEXT}
        signedBy={pack?.consents?.bcc_housing_benefit_consent_signed_by}
        signedDate={pack?.consents?.bcc_housing_benefit_consent_date}
      />

      {/* === PAGE 6 — WEEKLY SERVICE CHARGE AGREEMENT ============== */}
      <ConsentPage
        page={6} total={7} today={today} tenantName={tenant.full_name ?? "—"}
        title={`Weekly Service Charge agreement${pack?.consents?.service_charge_amount ? ` · £${pack.consents.service_charge_amount}/week` : ""}`}
        statement={SERVICE_CHARGE_TEXT}
        signedBy={pack?.consents?.service_charge_agreement_signed_by}
        signedDate={pack?.consents?.service_charge_agreement_date}
      />

      {/* === PAGE 7 — FIRE EVACUATION + FINAL SIGN-OFF ============ */}
      <ConsentPage
        page={7} total={7} today={today} tenantName={tenant.full_name ?? "—"}
        title="Fire Evacuation Policy"
        statement={FIRE_EVAC_TEXT}
        signedBy={pack?.consents?.fire_evacuation_signed_by}
        signedDate={pack?.consents?.fire_evacuation_date}
      >
        <div style={{ marginTop: 24, borderTop: "2px solid #0F1C2E", paddingTop: 12 }}>
          <h3 style={{ ...h3, marginTop: 0 }}>Printed-copy certification</h3>
          <p style={{ fontSize: 11, color: "#64748B", margin: "0 0 10px 0", lineHeight: 1.5 }}>
            The named staff member certifies that this printed pack is a true copy of the digital Sign-up pack for {tenant.full_name} on the date printed.
          </p>
          <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 16, fontSize: 12 }}>
            <KV label="Printed by" value={profile?.full_name ?? "—"} />
            <KV label="Date" value={today} />
          </div>
          <div style={{ marginTop: 14, borderBottom: "1px solid #0F1C2E", height: 36 }} />
          <div style={{ fontSize: 10, color: "#64748B", marginTop: 4 }}>Signature of the staff member printing this pack</div>
          {latestHash && (
            <div style={{ marginTop: 14, fontSize: 10, color: "#64748B", fontFamily: "'JetBrains Mono', monospace" }}>
              Digital record hash: {latestHash.slice(0, 16)}…{latestHash.slice(-16)}
            </div>
          )}
        </div>
      </ConsentPage>

      <style jsx global>{`
        @media print {
          .no-print { display: none !important; }
          body { background: #fff !important; }
          @page { margin: 14mm; size: A4; }
        }
      `}</style>
    </main>
  );
}

/* ──────────────────────── Shared bits ──────────────────────── */

const page: CSSProperties = { fontFamily: "Sora, system-ui, sans-serif", color: "#0F1C2E", maxWidth: 820, margin: "0 auto", background: "#FFFFFF" };
const sheet: CSSProperties = { padding: "28px 28px 24px 28px", pageBreakAfter: "always" };
const h2: CSSProperties = { fontSize: 15, textTransform: "uppercase", letterSpacing: "0.08em", color: "#fff", background: "#0F1C2E", padding: "8px 12px", margin: "24px 0 10px 0", borderRadius: 4 };
const h3: CSSProperties = { fontSize: 13, textTransform: "uppercase", letterSpacing: "0.06em", color: "#64748B", margin: "18px 0 8px 0" };

function Letterhead({ title, subtitle, dateLabel, dateValue }: { title: string; subtitle: string; dateLabel: string; dateValue: string }) {
  return (
    <header style={{ borderBottom: "2px solid #0F1C2E", paddingBottom: 10, display: "flex", justifyContent: "space-between", alignItems: "flex-end" }}>
      <div>
        <div style={{ fontSize: 10, color: "#64748B", textTransform: "uppercase", letterSpacing: "0.1em", fontWeight: 600 }}>{title}</div>
        <div style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>{subtitle}</div>
      </div>
      <div style={{ fontSize: 11, color: "#334155", textAlign: "right" }}>
        <div>{dateLabel}</div>
        <div style={{ fontWeight: 600, color: "#0F1C2E" }}>{dateValue}</div>
      </div>
    </header>
  );
}

function KV({ label, value, fullWidth, multiline }: { label: string; value: string | number | null | undefined; fullWidth?: boolean; multiline?: boolean }) {
  return (
    <div style={{ gridColumn: fullWidth ? "1 / -1" : undefined, minWidth: 0, marginBottom: 6 }}>
      <div style={{ fontSize: 11, color: "#64748B", marginBottom: 2 }}>{label}</div>
      <div style={{ fontSize: 13, color: value && value !== "—" ? "#0F1C2E" : "#94A3B8", whiteSpace: multiline ? "pre-wrap" : undefined, wordBreak: "break-word" }}>
        {value ?? "—"}
      </div>
    </div>
  );
}

function Photo({ tenantId, hasPhoto }: { tenantId: string; hasPhoto: boolean }) {
  if (!hasPhoto) return <div style={{ width: 120, height: 150, border: "1px dashed #CBD5E1", borderRadius: 6, color: "#94A3B8", fontSize: 10, display: "grid", placeItems: "center", textAlign: "center", padding: 8 }}>No photo on file</div>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={`/api/tenants/${tenantId}/photo`} alt="Tenant photo" style={{ width: 120, height: 150, objectFit: "cover", borderRadius: 6, border: "1px solid #CBD5E1" }} />;
}

function SignBox({ label, name, image, date, dateLabel }: { label: string; name: string; image?: string | null; date?: string | null; dateLabel: string }) {
  return (
    <div style={{ marginTop: 20, paddingTop: 14, borderTop: "1px solid #CBD5E1", pageBreakInside: "avoid" }}>
      <div style={{ fontSize: 11, color: "#64748B", marginBottom: 8 }}>{label}</div>
      <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr", gap: 16, fontSize: 12 }}>
        <div>
          <div style={{ fontSize: 10, color: "#64748B", marginBottom: 2 }}>Name</div>
          <div style={{ fontWeight: 600 }}>{name}</div>
        </div>
        <div>
          <div style={{ fontSize: 10, color: "#64748B", marginBottom: 2 }}>{dateLabel}</div>
          <div style={{ fontWeight: 600 }}>{date || "—"}</div>
        </div>
      </div>
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={image} alt="Signature" style={{ maxHeight: 50, display: "block", marginTop: 8 }} />
      ) : (
        <div style={{ marginTop: 12, borderBottom: "1px solid #0F1C2E", height: 36 }} />
      )}
      <div style={{ fontSize: 10, color: "#64748B", marginTop: 4 }}>Signature</div>
    </div>
  );
}

function PageFooter({ n, total }: { n: number; total: number }) {
  return <div style={{ marginTop: 20, paddingTop: 8, borderTop: "1px solid #EDE8E1", fontSize: 10, color: "#94A3B8", textAlign: "center" }}>Page {n} of {total}</div>;
}

function ConsentPage({
  page, total, today, tenantName, title, statement, signedBy, signedDate, children,
}: {
  page: number; total: number; today: string; tenantName: string;
  title: string; statement: string;
  signedBy?: string | null; signedDate?: string | null;
  children?: React.ReactNode;
}) {
  return (
    <section style={sheet}>
      <Letterhead title={title} subtitle={tenantName} dateLabel="Date" dateValue={today} />
      <div style={{ marginTop: 16, padding: "14px 16px", border: "1px solid #CBD5E1", borderRadius: 6, fontSize: 12.5, lineHeight: 1.6, color: "#334155", whiteSpace: "pre-wrap" }}>
        {statement}
      </div>
      <SignBox label="Tenant consent signature" name={tenantName} image={signedBy} date={signedDate} dateLabel="Date signed" />
      {children}
      <PageFooter n={page} total={total} />
    </section>
  );
}

/* ─── Consent statement texts (match the digital Consents UI, 140) ─── */

const DATA_PROTECTION_TEXT = `I understand that Reliance Social Housing CIC will collect, store and process personal information about me (including my name, date of birth, National Insurance number, contact details, next-of-kin contacts, benefits status, support needs, and records of support sessions and incidents) so that they can:
• provide my accommodation and the support service I have agreed to receive;
• meet their legal and regulatory obligations as a supported-housing provider;
• communicate on my behalf with Housing Benefit, the DWP, my GP, my probation officer, social services and any other agency involved in my care — but only where this is necessary for my support and I have agreed to it in advance;
• keep me and the people around me safe.

I understand that my information will be kept securely and only shared with people who need it to deliver my support, and that I can ask to see what is held about me or ask for it to be corrected at any time.

By signing below, I confirm that I have read and understood the above, and I give my consent on the terms set out.`;

const BCC_HB_TEXT = `I give my full consent to Birmingham City Council to:
• check internally with the Department for Work and Pensions (DWP) about any benefits I am entitled to or claiming; and
• discuss all matters relating to my Housing Benefit claim with Reliance Social Housing CIC, including any decisions, payments, suspensions or overpayments.

I understand that without this consent Reliance cannot chase payments on my behalf, and my rent may fall into arrears while issues are sorted out.`;

const SERVICE_CHARGE_TEXT = `I agree to pay the service charge shown above each week for as long as I live in the accommodation provided by Reliance Social Housing CIC.

I understand that:
• the service charge covers my support service, utilities and shared facilities (not my rent, which is covered by Housing Benefit);
• non-payment may put my place at risk;
• the amount may be reviewed, and any change will be notified to me in writing before it takes effect.`;

const FIRE_EVAC_TEXT = `I confirm that I have been shown and have understood the fire evacuation procedure for my accommodation, including:
• where the fire exits are;
• where the designated assembly point is;
• that I must leave the building immediately when the alarm sounds, without stopping to collect belongings;
• that I must not re-enter the building until a member of Reliance staff or the fire service tells me it is safe to do so.

I understand that keeping to this procedure is a condition of my occupancy.`;
