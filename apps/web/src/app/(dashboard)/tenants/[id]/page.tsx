/**
 * Tenant detail — letterhead, tabbed record, and the Personal Details form
 * (Form 3, all fields) derived from CanonicalTenantSchema. Save goes through
 * PATCH /api/tenants/[id] → writeWithAudit (H1). The audit stamp bar shows
 * provenance and updates after each save.
 *
 * Sessions / Service Charge / Intake Checklist tabs are filled in Sprint 2.
 */
"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { toast } from "../../../../lib/toast";
import {
  TITLES,
  BENEFIT_TYPES,
  BENEFIT_FREQUENCIES,
  type CanonicalTenant,
} from "@tenant-hub/validation";
import { useTenants } from "../../../../hooks/useTenants";
import { LetterheadBlock } from "../../../../components/LetterheadBlock";
import { AuditStampBar } from "../../../../components/AuditStampBar";
import { FormSection, TextField, SelectField } from "../../../../components/form/fields";
import { SessionsTab } from "../../../../components/tenant/SessionsTab";
import { LedgerTab } from "../../../../components/tenant/LedgerTab";
// 165 — HB claims card: claimed vs received per month, alongside the rent
// ledger on "The money" tab. Lets staff answer "did BCC pay what we invoiced?"
// at the tenant level; the monthly council report rolls it up across every
// tenant at once.
import { HBClaimsCard } from "../../../../components/finance/HBClaimsCard";
import { RelianceIntakeTab } from "../../../../components/tenant/RelianceIntakeTab";
import { SupportPlanTab } from "../../../../components/tenant/SupportPlanTab";
import { MaintenanceTab } from "../../../../components/tenant/MaintenanceTab";
import { IdCheckTab } from "../../../../components/tenant/IdCheckTab";
import { ReferencesPanel } from "../../../../components/tenant/ReferencesPanel";
import { JourneyStrip } from "../../../../components/tenant/JourneyStrip";
import { SignupPackTab } from "../../../../components/tenant/SignupPackTab";
// 157b — NotesTab import removed: Staff Notes is no longer a visible tab
// (?tab=notes now redirects to ?tab=personal). The data model, columns and
// API still exist; the right-rail surface is a follow-up.
import { MessagesTab } from "../../../../components/tenant/MessagesTab";
import { AskTab } from "../../../../components/tenant/AskTab";
import { DynamicFormTab, type FormTemplate } from "../../../../components/tenant/DynamicFormTab";
// 162 — FormsPanel (the 280px right rail) removed. It showed the same 7 sign-up
// pack sections as the Review & print pack tab in the Intake row (shipped
// 157b) — identical data, two places. Rume, 2026-12-11: "it can just be a
// bar that doesn't consume the whole UI/UX screen." Eviction Notice moved
// to the header actions (only unique thing the rail carried).
import { EvictionNoticeModal } from "../../../../components/EvictionNoticeModal";
import { BeforeYourNextContact } from "../../../../components/tenant/BeforeYourNextContact";
import { AvatarPhoto } from "../../../../components/AvatarPhoto";
import {
  SIGNUP_SECTIONS,
  slotMatches,
  slotCompleteDigitally,
  type SignupDigitalCtx,
  type SignupSlot,
} from "../../../../lib/signup";

/**
 * 157b — Rume, 2026-12-11: "Who they are is not part of the paper trail. The
 * paper trail is not part of who they are. Why did we make them different?
 * Their life with us is not part of the paper trail." The 4-row/14-tab IA
 * split the SAME Reliance booklet across three different parts of the UI
 * (Personal Details under Who-They-Are, Reliance Intake under Paper Trail,
 * Support Plan under Life-With-Us). Collapsed down to 3 rows / 9 tabs:
 *   · Intake        — the whole booklet as a linear wizard
 *   · Life with us  — live operations, not documents
 *   · Money         — the ledger
 * Right to Rent folds into Personal Details inline. Staff Notes is removed
 * as a visible tab (right-rail surface is a follow-up). Housing Benefit
 * STATUS/chasing lives in Money; the HB claim form itself is part of the
 * booklet and stays in Intake. Old deep-links (?tab=id-check, ?tab=notes)
 * redirect to ?tab=personal below.
 *
 * TODO (follow-up): inject an intake-completion % progress bar into
 * RelianceIntakeTab's header. Deferred here because Agent A owns that file
 * for this commit — doing it in page.tsx would mean shipping the % as a
 * sibling banner above the tab body, which fragments the step UI. Better to
 * push it into the tab header next pass.
 */
const TAB_GROUPS = [
  { key: "intake", label: "Intake" },
  { key: "life",   label: "Life with us" },
  { key: "money",  label: "The money" },
] as const;

type TabGroup = (typeof TAB_GROUPS)[number]["key"];

const CORE_TABS: Array<{ key: string; label: string; group: TabGroup }> = [
  // INTAKE — the whole Reliance booklet as a linear wizard. One row with
  // prev/next on each page. "Review & print pack" is the review-and-print
  // surface of the same pack, kept as the final step.
  { key: "personal",         label: "Personal details",     group: "intake" },
  { key: "reliance-intake",  label: "Reliance intake",      group: "intake" },
  { key: "signup",           label: "Review & print pack",  group: "intake" },
  // LIFE WITH US — live operations, not documents.
  { key: "support-plan",     label: "Support plan review",  group: "life" },
  { key: "sessions",         label: "Sessions",             group: "life" },
  { key: "maintenance",      label: "Maintenance",          group: "life" },
  { key: "messages",         label: "Messages",             group: "life" },
  { key: "diary",            label: "Diary",                group: "life" },
  { key: "ask",              label: "Ask the AI",           group: "life" },
  // MONEY — ledger. HB STATUS lives here (claim form stays in Intake as
  // part of the Reliance booklet).
  { key: "ledger",           label: "Service Charge",       group: "money" },
  { key: "housing-benefit",  label: "Housing Benefit",      group: "money" },
];

type FormState = Record<string, string>;

/** Human labels for save-validation errors, so "Please fix: X" always names a real field — regardless of which tab you're on when you hit Save (every save validates the whole record, not just the active tab). Every PATCHable key must be in here or the banner falls back to the raw snake_case name (what the user saw on 2026-10-28: "Please fix: Languages, HB Reference Number, HB Claim Date, hb_document_url, Probation Officer"). */
const FIELD_LABELS: Record<string, string> = {
  title: "Title", full_name: "Full name", dob: "Date of birth", nino: "National Insurance number",
  nationality: "Nationality", date_entry_uk: "Date of entry to UK", address: "Address", postcode: "Postcode",
  room_number: "Room number", moved_in: "Moved-in date", mobile: "Mobile", email: "Email", languages: "Languages",
  benefit_type: "Benefit type", benefit_frequency: "Benefit frequency", benefit_amount: "Benefit amount",
  housing_benefit_status: "Housing benefit status",
  nok_name: "Next of kin name", nok_relationship: "Next of kin relationship", nok_phone: "Next of kin phone", nok_address: "Next of kin address",
  doctor: "Doctor / GP", probation_officer: "Probation officer",
  hb_reference_number: "HB reference number", hb_claim_date: "HB claim date", hb_document_url: "HB document",
  photo_url: "Photo", brand: "Brand", entry_method: "Entry method",
};

/** Translate Zod's raw type-mismatch messages into something a care worker can
 *  act on. Rume 2026-10-28: "Expected string, received null" is not a message
 *  for a customer. Called at render time on each validation issue. */
function friendlyIssue(message: string): string {
  if (/Expected .*, received null/i.test(message))      return "Required";
  if (/Expected .*, received undefined/i.test(message)) return "Required";
  if (/Required/i.test(message) && message.length < 20) return "Required";
  return message;
}

const EDITABLE_STRING_FIELDS = [
  "full_name", "dob", "nino", "nationality", "date_entry_uk",
  "address", "postcode", "room_number", "moved_in", "mobile", "email", "languages",
  "nok_name", "nok_relationship", "nok_phone", "nok_address",
  "doctor", "probation_officer",
  "hb_reference_number", "hb_claim_date", "hb_document_url"
] as const;

// 117 — the toDateInput helper is now in a shared lib, used at every "server
// data lands in form state" seam across the app. See lib/date-input.ts.
import { toDateInput as toDateInputShared } from "../../../../lib/date-input";
const DATE_FIELDS = new Set<string>(["dob", "moved_in", "date_entry_uk", "hb_claim_date"]);

function toForm(t: CanonicalTenant): FormState {
  const f: FormState = {};
  for (const k of EDITABLE_STRING_FIELDS) {
    const raw = t[k] as unknown;
    f[k] = DATE_FIELDS.has(k) ? toDateInputShared(raw) : (typeof raw === "string" ? raw : (raw as string | undefined) ?? "");
  }
  f["title"] = t.title ?? "";
  f["benefit_type"] = t.benefit_type ?? "";
  f["benefit_frequency"] = t.benefit_frequency ?? "";
  f["brand"] = t.brand ?? "";
  f["benefit_amount"] = t.benefit_amount != null ? String(t.benefit_amount) : "";
  f["housing_benefit_status"] = t.housing_benefit_status ?? "in_progress";
  return f;
}

export default function TenantDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const searchParams = useSearchParams();
  const tab = searchParams.get("tab") ?? "personal";
  const { refetch } = useTenants();

  const [tenant, setTenant] = useState<CanonicalTenant | null>(null);
  const [form, setForm] = useState<FormState>({});
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<string | null>(null);
  const [hbError, setHbError] = useState<string | null>(null);
  const [evictionOpen, setEvictionOpen] = useState(false);
  const [validationIssues, setValidationIssues] = useState<Record<string, string>>({});
  const [latestAudit, setLatestAudit] = useState<{ user_name?: string; blockchain_hash?: string } | null>(null);
  const [templates, setTemplates] = useState<FormTemplate[]>([]);

  const TABS = useMemo(() => {
    return [
      ...CORE_TABS,
      // Custom form templates come in from the org's own form library; they
      // are part of the intake booklet (each is a form to fill), so they
      // live alongside the Reliance intake under "Intake".
      ...templates.map((t) => ({ key: t.key, label: t.name, group: "intake" as TabGroup, template: t })),
    ];
  }, [templates]);

  const load = useCallback(async () => {
    const res = await fetch(`/api/tenants/${id}`);
    if (!res.ok) {
      const b = await res.json().catch(() => null);
      setLoadError(b?.error ?? `${res.status} ${res.statusText}`);
      return;
    }
    const data = (await res.json()) as CanonicalTenant;
    setTenant(data);
    setForm(toForm(data));
    // Get the creation audit log to show who entered this record
    const a = await fetch(`/api/audit-logs?tenant=${id}&action=CREATE&limit=1`).then((r) => (r.ok ? r.json() : []));
    if (Array.isArray(a) && a[0]) setLatestAudit(a[0]);

    // Get the custom form templates available
    const tRes = await fetch(`/api/form-templates`);
    if (tRes.ok) setTemplates(await tRes.json());
    
    // Auto-seed reliance pack
    await fetch('/api/seed').catch(() => {});
  }, [id]);

  useEffect(() => {
    void load();
  }, [load]);

  // 157b — backwards-compat for the two tabs the IA restructure retired.
  // Right to Rent is now inline inside Personal Details; Staff Notes was
  // removed as a visible tab (its API and columns still live, the right-rail
  // surface is a follow-up). Old bookmarks and email links shouldn't 404.
  useEffect(() => {
    if (tab === "id-check" || tab === "notes") {
      router.replace(`/tenants/${id}?tab=personal`);
    }
  }, [tab, id, router]);

  // 141 — subStep flows to tabs that have internal steps (today: Reliance
  // Intake). The signup pack's "Open form" passes it so clicking "Missing
  // persons form" lands on tab=reliance-intake&step=missing-person, not the
  // dashboard step. Any tab without an internal step just ignores it.
  function setTab(key: string, subStep?: string) {
    const url = subStep
      ? `/tenants/${id}?tab=${key}&step=${subStep}`
      : `/tenants/${id}?tab=${key}`;
    router.replace(url);
  }

  function set(field: string, value: string) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  const patch = useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(form)) {
      if (v === "") {
        // Explicitly send null so the DB clears the field
        out[k] = null;
        continue;
      }
      // Transform numerical fields and enum fields correctly
      if (k === "benefit_amount") out[k] = Number(v);
      else if (k === "brand") out[k] = v;
      else out[k] = v;
    }
    return out;
  }, [form]);

  async function onSave() {
    setSaving(true);
    setSaveMsg(null);
    setValidationIssues({});
    const res = await fetch(`/api/tenants/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    setSaving(false);
    if (!res.ok) {
      const b = await res.json().catch(() => null);
      if (b?.issues) {
        const issues: Record<string, string> = {};
        // Translate raw Zod messages ("Expected string, received null") into
        // the one-word "Required" the field needs. Keeps the inline error short
        // and intelligible even for staff who've never seen Zod's phrasing.
        for (const i of b.issues) issues[i.path[0]] = friendlyIssue(i.message);
        setValidationIssues(issues);
        // Saving from ANY tab validates the whole record, but a field's inline
        // error only renders while that field's own tab is open — on a
        // different tab the problem used to vanish into an unhelpful generic
        // banner. Naming the actual field(s) here means it's never invisible,
        // regardless of which tab you're looking at when you hit Save. Dedupe
        // in case the server returns the same key twice (nested path lists).
        const names = Array.from(new Set(
          b.issues.map((i: { path: string[] }) => { const key = i.path[0] ?? "field"; return FIELD_LABELS[key] ?? key; })
        )).join(", ");
        setSaveMsg(`✗ Please fix: ${names}`);
      } else {
        setSaveMsg(`✗ ${b?.error ?? "Save failed"}`);
      }
      return;
    }
    setSaveMsg(`✓ Saved at ${new Date().toLocaleTimeString("en-GB")}`);
    await load();
    void refetch(); // H8 — keep the list live
  }

  if (loadError) {
    return (
      <div style={{ padding: "1.75rem" }}>
        <div style={{ color: "#E05252", fontSize: "14px" }}>Error loading tenant: {loadError}</div>
      </div>
    );
  }

  return (
    // 162 — outer flex used to hold [main + FormsPanel right rail]; now one
    // child, so the tenant page gets the full viewport. maxWidth stays as a
    // readability cap on huge monitors.
    <div style={{ display: "flex", minHeight: "100%" }}>
      <div className="print-area" style={{ flex: 1, minWidth: 0, padding: "1.75rem", fontFamily: "'Sora', sans-serif", maxWidth: "1200px" }}>
        <div style={{ display: "flex", gap: "16px", alignItems: "flex-start", marginBottom: "16px" }}>
        <div style={{ flex: 1, display: "flex", gap: "16px", alignItems: "center" }}>
          {/* View / change / take / remove — the same photo experience as a phone contact (AvatarPhoto). */}
          <AvatarPhoto
            src={tenant?.photo_url ? `/api/tenants/${id}/photo` : null}
            name={tenant?.full_name ?? ""}
            size={72}
            editable
            onUpload={async (file) => {
              const form = new FormData();
              form.append("file", file);
              const res = await fetch(`/api/tenants/${id}/photo`, { method: "POST", body: form });
              if (!res.ok) { const b = await res.json().catch(() => null); throw new Error(b?.error ?? "Photo did not save"); }
              setTenant((prev) => (prev ? { ...prev, photo_url: `/api/tenants/${id}/photo` } : null));
            }}
            onRemove={async () => {
              const res = await fetch(`/api/tenants/${id}/photo`, { method: "DELETE" });
              if (!res.ok) { const b = await res.json().catch(() => null); throw new Error(b?.error ?? "Could not remove the photo"); }
              setTenant((prev) => (prev ? { ...prev, photo_url: undefined } : null));
            }}
          />
          <div style={{ flex: 1 }}>
            {/* 148 — Rume 2026-12-10: "whenever it's the room numbers it's
                not dynamic." Header used to read tenants.room_number (a
                legacy free-text cache nobody kept in sync) which made it
                disagree with the "Not housed yet" banner below — classic
                H3 split-brain. Deriving from the _housing summary (from
                /api/tenants/[id], 119) which joins through the active
                tenancy → unit → property so it can never lie: when the
                tenant isn't housed, no room line renders at all. */}
            <LetterheadBlock
              roomNumber={
                (tenant as { _housing?: { is_housed?: boolean; unit_reference?: string | null; property_name?: string | null } } | undefined)?._housing?.is_housed
                  ? [
                      (tenant as { _housing?: { unit_reference?: string | null } })._housing?.unit_reference,
                      (tenant as { _housing?: { property_name?: string | null } })._housing?.property_name,
                    ]
                      .filter(Boolean)
                      .join(" · ") || undefined
                  : undefined
              }
              date={tenant?.full_name}
            />
          </div>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: "8px", minWidth: "220px" }}>
          <select
            value={tenant?.housing_benefit_status || "in_progress"}
            onChange={async (e) => {
              const val = e.target.value as "active" | "in_progress" | "suspended";
              const previous = tenant?.housing_benefit_status ?? "in_progress";
              set("housing_benefit_status", val);
              setHbError(null);
              // Optimistic UI update — reverted below if the save actually fails.
              if (tenant) {
                setTenant({ ...tenant, housing_benefit_status: val });
              }
              try {
                const res = await fetch(`/api/tenants/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ housing_benefit_status: val }) });
                if (!res.ok) {
                  const b = await res.json().catch(() => null);
                  setHbError(b?.error ?? "Didn't save. Reverted to the previous status.");
                  if (tenant) setTenant({ ...tenant, housing_benefit_status: previous });
                  set("housing_benefit_status", previous);
                }
              } catch {
                setHbError("Could not reach the server. Reverted to the previous status.");
                if (tenant) setTenant({ ...tenant, housing_benefit_status: previous });
                set("housing_benefit_status", previous);
              }
            }}
            style={{ 
              padding: "10px", borderRadius: "8px", border: "1px solid #EDE8E1", fontSize: "12px", fontWeight: 700,
              background: tenant?.housing_benefit_status === "active" ? "#f0fdf4" : tenant?.housing_benefit_status === "suspended" ? "#fef2f2" : "#fffbeb",
              color: tenant?.housing_benefit_status === "active" ? "#166534" : tenant?.housing_benefit_status === "suspended" ? "#991b1b" : "#b45309"
            }}
          >
            <option value="active">🟢 HB ACTIVE (Green)</option>
            <option value="in_progress">🟠 HB IN PROGRESS (Orange)</option>
            <option value="suspended">🔴 HB SUSPENDED (Red)</option>
          </select>
          {hbError && <p style={{ color: "#E05252", fontSize: "12px", margin: 0 }}>{hbError}</p>}

          <button
            onClick={() => {
              if (tenant?.housing_benefit_status !== "active") {
                toast.err("Housing benefit is not Active yet — resolve the benefit first, then mark Ready to Move-In.");
              } else {
                toast.ok("Tenant marked as Ready to Move-In");
              }
            }}
            style={{ padding: "10px", background: "var(--navy)", color: "#fff", borderRadius: "8px", border: "none", fontWeight: 600, fontSize: "12px", cursor: "pointer" }}
          >
            Mark as Ready to Move-In
          </button>
          <button
            onClick={async () => {
              const toArchive = !tenant?.is_archived;
              if (!window.confirm(toArchive ? "Archive this tenant? They will be marked as Gray." : "Unarchive this tenant?")) return;
              // 122 — was fire-and-forget. Now surfaces success/failure via the
              // toast bus, same shape every other mutation will use.
              const res = await fetch(`/api/tenants/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ is_archived: toArchive }) });
              if (!res.ok) {
                const b = await res.json().catch(() => null);
                toast.err(b?.error ?? `Could not ${toArchive ? "archive" : "unarchive"} tenant`);
                return;
              }
              toast.ok(toArchive ? "Tenant archived" : "Tenant unarchived");
              void load();
            }}
            style={{ padding: "10px", background: tenant?.is_archived ? "#e5e7eb" : "#f3f4f6", color: "#374151", borderRadius: "8px", border: "1px solid #d1d5db", fontWeight: 600, fontSize: "12px", cursor: "pointer" }}
          >
            {tenant?.is_archived ? "Unarchive Tenant" : "Archive Tenant (Gray)"}
          </button>
          {/* 162 — Eviction Notice moved from the deleted right rail into the
              header actions column, alongside Archive. Destructive-adjacent,
              brick colour, out of the way until needed. */}
          <button
            onClick={() => setEvictionOpen(true)}
            style={{ padding: "10px", background: "rgba(224,82,82,0.06)", color: "#E05252", borderRadius: "8px", border: "1px solid rgba(224,82,82,0.3)", fontWeight: 600, fontSize: "12px", cursor: "pointer" }}
          >
            ⚠️ Eviction Notice
          </button>
        </div>
      </div>

      {/* 119 — "Not housed yet" CTA. When the tenant has no active tenancy,
          the Journey strip reads station 4 as red with no obvious next step.
          Surface the placement path before the journey so staff don't have to
          dig into Properties → the property → Add tenancy. */}
      {tenant && (tenant as { _housing?: { is_housed: boolean } })._housing?.is_housed === false && (
        <div style={{
          marginBottom: "12px", padding: "12px 16px", borderRadius: "10px",
          background: "rgba(232,168,76,0.12)", border: "1px solid rgba(232,168,76,0.4)",
          display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap",
        }}>
          <div style={{ flex: 1, minWidth: 220 }}>
            <strong style={{ color: "#8A5A00", fontSize: 14 }}>Not housed yet.</strong>
            <span style={{ color: "#8A5A00", fontSize: 13 }}> This tenant exists in the system but isn&apos;t placed in a room. Place them from a property page.</span>
          </div>
          <Link href="/properties" style={{
            padding: "8px 14px", borderRadius: 8, background: "var(--amber)",
            color: "var(--navy)", textDecoration: "none", fontWeight: 700, fontSize: 13,
          }}>Browse properties →</Link>
        </div>
      )}
      {/* 123 — ambient cadence chips. Quarterly review due / wellbeing check
          due; both silently invisible in the UI until this commit. Fetched
          separately so the page doesn't block on them. */}
      {id && <CadenceChips tenantId={id} onOpenSessions={(kind) => router.replace(`/tenants/${id}?tab=sessions${kind ? `&kind=${kind}` : ""}`)} />}
      {id && <JourneyStrip tenantId={id} />}

      {id && <BeforeYourNextContact tenantId={id} />}

      {/* TABS — grouped under four named sections so the manager reads WHAT the tabs are, not just a list.
          Journey strip above is the primary spine; this is the deep-dive safety net. */}
      <div className="tab-groups" style={{ display: "grid", gap: "6px", margin: "18px 0 14px", padding: "4px 0 8px", borderBottom: "1px solid #EDE8E1" }}>
        {TAB_GROUPS.map((g) => {
          const groupTabs = TABS.filter((t) => t.group === g.key);
          if (groupTabs.length === 0) return null;
          return (
            <div key={g.key} style={{ display: "grid", gridTemplateColumns: "160px 1fr", alignItems: "center", gap: "16px", padding: "4px 0" }}>
              {/* 156 — Rume, 2026-12-11: "WHO THEY ARE / PAPER TRAIL / LIFE
                  WITH US / THE MONEY should be a blue highlight. So we know
                  that it's a sub tab to other things that can be clicked.
                  That's a UI UX blunder." Promoting the group label from
                  muted grey text to a navy pill — now reads as "category
                  heading for the tabs on this row", not as another chip. */}
              <span style={{
                display: "inline-block",
                justifySelf: "end",
                fontSize: "10px",
                fontWeight: 700,
                color: "#F8F4EF",
                background: "var(--navy)",
                textTransform: "uppercase",
                letterSpacing: "0.09em",
                lineHeight: 1.2,
                padding: "5px 11px",
                borderRadius: "999px",
                whiteSpace: "nowrap",
              }}>
                {g.label}
              </span>
              <div style={{ display: "flex", flexWrap: "wrap", gap: "2px" }}>
                {groupTabs.map((t) => {
                  const active = tab === t.key;
                  return (
                    <button
                      key={t.key}
                      onClick={() => setTab(t.key)}
                      style={{
                        padding: "7px 12px",
                        border: "none",
                        borderRadius: "6px",
                        background: active ? "rgba(232,168,76,0.12)" : "transparent",
                        cursor: "pointer",
                        fontFamily: "'Sora', sans-serif",
                        fontSize: "13px",
                        fontWeight: active ? 700 : 500,
                        color: active ? "var(--navy)" : "#7A8499",
                        borderBottom: active ? "2px solid var(--amber)" : "2px solid transparent",
                      }}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      {tab === "personal" && (
        <div>
          <FormSection title="1 · Personal Information">
            <SelectField label="Title" value={form["title"] ?? ""} onChange={(v) => set("title", v)} options={TITLES as unknown as string[]} required />
            {validationIssues["title"] && <div style={{color:"#E05252", fontSize:"12px"}}>{validationIssues["title"]}</div>}
            
            <TextField label="Full Name" value={form["full_name"] ?? ""} onChange={(v) => set("full_name", v)} required />
            {validationIssues["full_name"] && <div style={{color:"#E05252", fontSize:"12px"}}>{validationIssues["full_name"]}</div>}
            
            <TextField label="Date of Birth" type="date" value={form["dob"] ?? ""} onChange={(v) => set("dob", v)} required />
            {validationIssues["dob"] && <div style={{color:"#E05252", fontSize:"12px"}}>{validationIssues["dob"]}</div>}
            
            <TextField label="National Insurance No." value={form["nino"] ?? ""} onChange={(v) => set("nino", v)} mono required />
            {validationIssues["nino"] && <div style={{color:"#E05252", fontSize:"12px"}}>{validationIssues["nino"]}</div>}
            
            <TextField label="Nationality" value={form["nationality"] ?? ""} onChange={(v) => set("nationality", v)} required />
            {validationIssues["nationality"] && <div style={{color:"#E05252", fontSize:"12px"}}>{validationIssues["nationality"]}</div>}
            
            <TextField label="Date of Entry to UK" type="date" value={form["date_entry_uk"] ?? ""} onChange={(v) => set("date_entry_uk", v)} />
            {validationIssues["date_entry_uk"] && <div style={{color:"#E05252", fontSize:"12px"}}>{validationIssues["date_entry_uk"]}</div>}
          </FormSection>

          <FormSection title="2 · Accommodation">
            <label style={{ display: "block" }}>
              <span style={{ display: "block", fontSize: "11px", fontWeight: 600, color: "var(--navy)", marginBottom: "4px" }}>
                HMO Assignment (Brand) <span style={{ color: "#E05252" }}>*</span>
              </span>
              <select 
                value={form["brand"] ?? ""} 
                onChange={(e) => set("brand", e.target.value)} 
                required
                style={{ width: "100%", minHeight: "44px", padding: "9px 11px", borderRadius: "8px", border: "1px solid #EDE8E1", fontFamily: "'Sora', sans-serif", fontSize: "14px", background: "#fff", boxSizing: "border-box" }}
              >
                <option value="mattys_place">Matty&apos;s Place</option>
                <option value="reliance">Reliance Housing</option>
              </select>
            </label>
            {validationIssues["brand"] && <div style={{color:"#E05252", fontSize:"12px"}}>{validationIssues["brand"]}</div>}
            
            <TextField label="Address" value={form["address"] ?? ""} onChange={(v) => set("address", v)} required />
            {validationIssues["address"] && <div style={{color:"#E05252", fontSize:"12px"}}>{validationIssues["address"]}</div>}
            
            <TextField label="Postcode" value={form["postcode"] ?? ""} onChange={(v) => set("postcode", v)} mono required />
            {validationIssues["postcode"] && <div style={{color:"#E05252", fontSize:"12px"}}>{validationIssues["postcode"]}</div>}
            
            <TextField label="Room Number" value={form["room_number"] ?? ""} onChange={(v) => set("room_number", v)} placeholder="Room 1" required />
            {validationIssues["room_number"] && <div style={{color:"#E05252", fontSize:"12px"}}>{validationIssues["room_number"]}</div>}
            
            <TextField label="Moved-in Date" type="date" value={form["moved_in"] ?? ""} onChange={(v) => set("moved_in", v)} required />
            {validationIssues["moved_in"] && <div style={{color:"#E05252", fontSize:"12px"}}>{validationIssues["moved_in"]}</div>}
            
            <TextField label="Mobile" value={form["mobile"] ?? ""} onChange={(v) => set("mobile", v)} mono required />
            {validationIssues["mobile"] && <div style={{color:"#E05252", fontSize:"12px"}}>{validationIssues["mobile"]}</div>}
            
            <TextField label="Email" type="email" value={form["email"] ?? ""} onChange={(v) => set("email", v)} />
            {validationIssues["email"] && <div style={{color:"#E05252", fontSize:"12px"}}>{validationIssues["email"]}</div>}
            
            <TextField label="Languages" value={form["languages"] ?? ""} onChange={(v) => set("languages", v)} />
            {validationIssues["languages"] && <div style={{color:"#E05252", fontSize:"12px"}}>{validationIssues["languages"]}</div>}
          </FormSection>

          <FormSection title="3 · Financial">
            <SelectField label="Benefit Type" value={form["benefit_type"] ?? ""} onChange={(v) => set("benefit_type", v)} options={BENEFIT_TYPES as unknown as string[]} required />
            <SelectField label="Frequency" value={form["benefit_frequency"] ?? ""} onChange={(v) => set("benefit_frequency", v)} options={BENEFIT_FREQUENCIES as unknown as string[]} required />
            <TextField label="Amount (£)" type="number" value={form["benefit_amount"] ?? ""} onChange={(v) => set("benefit_amount", v)} mono required />
          </FormSection>

          <FormSection title="4 · Next of Kin">
            <TextField label="Name" value={form["nok_name"] ?? ""} onChange={(v) => set("nok_name", v)} required />
            <TextField label="Relationship" value={form["nok_relationship"] ?? ""} onChange={(v) => set("nok_relationship", v)} required />
            <TextField label="Phone" value={form["nok_phone"] ?? ""} onChange={(v) => set("nok_phone", v)} mono required />
            <TextField label="Address" value={form["nok_address"] ?? ""} onChange={(v) => set("nok_address", v)} />
          </FormSection>

          {/* External contacts — the people outside Reliance who already work
              with this tenant. Doctor/GP and Probation Officer live here as
              the canonical input: Reliance Intake Stage 2 pre-populates FROM
              these on open. Further professional contacts (Social worker,
              CPN, Psychiatrist, physical/mental health notes, drug & alcohol
              worker) are captured on Reliance Intake → Stage 2 & Agreement —
              one source of truth for each, no duplicate typing. */}
          <section
            style={{
              marginBottom: "22px",
              padding: "14px 16px",
              background: "var(--cream)",
              borderRadius: "10px",
              border: "1px solid #EDE8E1",
            }}
          >
            <h3
              style={{
                fontSize: "13px",
                fontWeight: 700,
                color: "var(--navy)",
                marginBottom: "4px",
              }}
            >
              5 · External contacts
            </h3>
            <p style={{ fontSize: "11px", color: "#7A8499", marginBottom: "12px", lineHeight: 1.4 }}>
              People outside Reliance who work with this tenant. Social worker, CPN, Psychiatrist, physical &amp; mental health notes and drug/alcohol worker contacts are captured on{" "}
              <button
                type="button"
                onClick={() => setTab("reliance-intake", "stage2")}
                style={{
                  background: "none",
                  border: "none",
                  padding: 0,
                  color: "var(--amber)",
                  fontWeight: 700,
                  cursor: "pointer",
                  textDecoration: "underline",
                  fontFamily: "inherit",
                  fontSize: "11px",
                }}
              >
                Reliance Intake &rarr; Stage 2 &amp; Agreement
              </button>
              .
            </p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: "12px" }}>
              <TextField label="Doctor / GP" value={form["doctor"] ?? ""} onChange={(v) => set("doctor", v)} />
              <TextField label="Tenant's probation officer (if any)" value={form["probation_officer"] ?? ""} onChange={(v) => set("probation_officer", v)} />
            </div>
          </section>

          {/* 157b — Right to Rent folds inline here. The paper trail is not a
              separate part of who they are; the ID check and references panel
              sit with the identity fields they apply to. Full data path is
              unchanged — same IdCheckTab + ReferencesPanel components, just
              rendered on this tab now instead of under their own. */}
          <section
            style={{
              marginBottom: "22px",
              padding: "14px 16px",
              background: "var(--cream)",
              borderRadius: "10px",
              border: "1px solid #EDE8E1",
            }}
          >
            <h3
              style={{
                fontSize: "13px",
                fontWeight: 700,
                color: "var(--navy)",
                marginBottom: "4px",
              }}
            >
              6 &middot; Right to Rent &amp; references
            </h3>
            <p style={{ fontSize: "11px", color: "#7A8499", marginBottom: "12px", lineHeight: 1.4 }}>
              Run the third-party ID report and capture any professional references
              here, alongside the identity fields they verify. You always make the
              right-to-rent call yourself from what comes back.
            </p>
            <IdCheckTab tenantId={id} />
            <ReferencesPanel tenantId={id} />
          </section>

          {/* ConfidentialityDeclaration deliberately not rendered here any more
              (walkthrough 2026-10-09: "take it out of there so the user doesn't
              see it"). The signed declaration still exists as a document — it
              is reached from the Documents tab, not pinned under every form. */}

          <div style={{ marginBottom: "14px", display: "flex", flexDirection: "column", gap: "6px" }}>
            {/* Subject-of-data line — names the tenant this record is about,
                shown ABOVE the audit footer so the subject (About) is never
                confused with the author (Entered by). JetBrains Mono to match
                the stamp bar directly below it. */}
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: "10px",
                padding: "8px 14px",
                background: "var(--navy)",
                color: "#C7CFDD",
                borderRadius: "10px",
                fontFamily: "'JetBrains Mono', monospace",
                fontSize: "11px",
              }}
            >
              <span aria-hidden>👤</span>
              <span>About: {tenant?.full_name ?? "—"}</span>
            </div>
            <AuditStampBar
              enteredBy={latestAudit?.user_name ?? "Staff"}
              timestamp={tenant?.updated_at ?? tenant?.created_at}
              method={tenant?.entry_method}
              hash={latestAudit?.blockchain_hash}
            />
          </div>

          {/* SAVE ACTION BAR */}
          <div className="action-bar no-print" style={{ display: "flex", alignItems: "center", gap: "14px" }}>
            <button
              onClick={onSave}
              disabled={saving}
              style={{
                minHeight: "56px",
                padding: "0 26px",
                borderRadius: "8px",
                border: "none",
                background: "var(--navy)",
                color: "#fff",
                fontWeight: 700,
                fontSize: "14px",
                cursor: saving ? "not-allowed" : "pointer",
                fontFamily: "'Sora', sans-serif",
              }}
            >
              {saving ? "Saving…" : "Save changes"}
            </button>
            <button
              onClick={() => window.print()}
              style={{
                minHeight: "56px",
                padding: "0 26px",
                borderRadius: "8px",
                border: "1px solid #38bdf8",
                background: "#f0f9ff",
                color: "#0ea5e9",
                fontWeight: 600,
                fontSize: "14px",
                cursor: "pointer",
                fontFamily: "'Sora', sans-serif",
              }}
            >
              🖨️ Print Form
            </button>
            <button
              onClick={() => window.open(`/tenants/${id}/print`, '_blank')}
              style={{
                minHeight: "56px",
                padding: "0 26px",
                borderRadius: "8px",
                border: "1px solid #1E7F4F",
                background: "#f0fdf4",
                color: "#1E7F4F",
                fontWeight: 600,
                fontSize: "14px",
                cursor: "pointer",
                fontFamily: "'Sora', sans-serif",
              }}
            >
              📑 Print Full Dossier
            </button>
          </div>
          {saveMsg && (
            // Lifted out of the inline row so a multi-field "Please fix: X, Y, Z"
            // doesn't get squeezed to the right of the buttons and spill off-screen
            // (what the user saw on 2026-10-28, screenshot: "X Please fix: Languages,
            //  HB Reference Number, HB Claim Date, hb_document_url, Probation Officer"
            // wrapping into the Dossier button column). Now gets its own full-width
            // banner below the buttons where every field name is visible on one line.
            <div style={{
              marginTop: "12px",
              padding: "10px 14px",
              borderRadius: "8px",
              background: saveMsg.startsWith("✓") ? "#ECF9F1" : "#FDECEC",
              border: `1px solid ${saveMsg.startsWith("✓") ? "#A6D9BB" : "#F4B4B4"}`,
              color: saveMsg.startsWith("✓") ? "#1E7F4F" : "#B23434",
              fontSize: "13px", fontWeight: 500,
            }}>
              {saveMsg}
            </div>
          )}
        </div>
      )}

      {tab === "housing-benefit" && (
        <div>
          {form["hb_claim_date"] && new Date(form["hb_claim_date"]) < new Date(Date.now() - 14 * 24 * 60 * 60 * 1000) && form["housing_benefit_status"] === "in_progress" && (
            <div style={{ background: "#fffbeb", border: "1px solid #f59e0b", color: "#b45309", padding: "12px", borderRadius: "8px", marginBottom: "16px", fontWeight: 600 }}>
              ⚠️ Claim pending for &gt; 14 days. Please follow up!
            </div>
          )}
          <FormSection title="Housing Benefit Claim Information">
            <TextField label="HB Reference Number" value={form["hb_reference_number"] ?? ""} onChange={(v) => set("hb_reference_number", v)} />
            <TextField label="Claim Date" type="date" value={form["hb_claim_date"] ?? ""} onChange={(v) => set("hb_claim_date", v)} />
            <SelectField label="Status" value={form["housing_benefit_status"] ?? "in_progress"} onChange={(v) => set("housing_benefit_status", v)} options={["active", "in_progress", "suspended"]} />
            <div style={{ marginTop: "16px" }}>
              <label style={{ display: "block", fontSize: "12px", color: "#7A8499", marginBottom: "6px", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.05em" }}>Upload Evidence Document</label>
              <input type="file" accept="application/pdf,image/*" onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const body = new FormData();
                  body.append("tenant_id", id);
                  body.append("name", "Housing Benefit Evidence: " + file.name);
                  body.append("file", file);
                  const res = await fetch("/api/documents", { method: "POST", body });
                  if (!res.ok) {
                    const b = await res.json().catch(() => null);
                    throw new Error(b?.error ?? `${res.status} ${res.statusText}`);
                  }
                  const data = await res.json();
                  set("hb_document_url", `/api/documents/${data.id}/file`);
                  toast.ok("Document uploaded to the vault");
                } catch (err) {
                  toast.err("Could not upload: " + (err instanceof Error ? err.message : "unknown error"));
                } finally {
                  e.target.value = '';
                }
              }} style={{ display: "block", marginBottom: "8px", padding: "8px", border: "1px solid #d1d5db", borderRadius: "6px", width: "100%", background: "#f9fafb", cursor: "pointer" }} />
              {form["hb_document_url"] && (
                <div style={{ marginTop: "8px", padding: "12px", background: "#f0fdf4", border: "1px solid #bbf7d0", borderRadius: "8px", display: "flex", alignItems: "center", gap: "8px" }}>
                  <span style={{ fontSize: "20px" }}>✅</span>
                  <div style={{ display: "flex", flexDirection: "column" }}>
                    <span style={{ fontSize: "13px", color: "#166534", fontWeight: 600 }}>Document Safely Uploaded</span>
                    <a href={form["hb_document_url"]} target="_blank" rel="noreferrer" style={{ fontSize: "12px", color: "var(--navy)", textDecoration: "underline" }}>
                      View Evidence Document
                    </a>
                  </div>
                </div>
              )}
            </div>
          </FormSection>
          <div className="action-bar no-print" style={{ display: "flex", alignItems: "center", gap: "14px", marginTop: "24px" }}>
            <button
              onClick={onSave}
              disabled={saving}
              style={{
                minHeight: "56px",
                padding: "0 26px",
                borderRadius: "8px",
                border: "none",
                background: "var(--navy)",
                color: "#fff",
                fontWeight: 700,
                fontSize: "14px",
                cursor: saving ? "not-allowed" : "pointer",
                fontFamily: "'Sora', sans-serif",
                opacity: saving ? 0.7 : 1,
              }}
            >
              {saving ? "Saving..." : "Save Changes"}
            </button>
            {saveMsg && (
              <span style={{ fontSize: "13px", color: saveMsg.startsWith("✓") ? "#1E7F4F" : "#E05252" }}>
                {saveMsg}
              </span>
            )}
          </div>

          {/* 165 — HB status (above) is the FLAG; HB claims (below) is the
              MONEY: claimed vs received per month, with BCC reference and
              variance. Rendered on both the ledger and HB tab so staff can
              reach it from either side of "The money". */}
          <HBClaimsCard tenantId={id} />
        </div>
      )}

      {tab === "support-plan" && <SupportPlanTab tenantId={id} tenant={tenant!} />}
      {tab === "reliance-intake" && <RelianceIntakeTab tenantId={id} tenant={tenant!} />}
      {tab === "signup" && (
        <>
          <PackProgressStrip tenantId={id} />
          <SignupPackTab tenantId={id} onOpenTab={(t, sub) => setTab(t, sub)} />
        </>
      )}
      {tab === "sessions" && <SessionsTab tenantId={id} tenantName={tenant?.full_name} />}
      {tab === "ledger" && (
        <>
          <LedgerTab tenantId={id} />
          {/* 165 — HB claims live under "The money" tab group, right next to
              the rent ledger. Same tenantId, no prop drilling: the card
              fetches its own rows from /api/hb-claims. */}
          <HBClaimsCard tenantId={id} />
        </>
      )}
      {tab === "maintenance" && <MaintenanceTab tenantId={id} roomNumber={tenant?.room_number} />}
      {/* 116 — `?tab=documents` now aliases to the Sign-up pack (documents
          nest under it; the tab is no longer in CORE_TABS). Existing links
          and emails that point to ?tab=documents keep working. */}
      {tab === "documents" && <SignupPackTab tenantId={id} onOpenTab={(t, sub) => setTab(t, sub)} />}
      {/* 157b — tenant-scoped diary surface. The full /diary page already
          lists entries across every tenant; this tab is the narrow slice
          for this one. Placeholder for now; follow-up builds the embedded
          view. Preserves the IA entry point so staff know to look here. */}
      {tab === "diary" && (
        <div style={{ marginTop: 20, padding: "32px 20px", textAlign: "center", background: "var(--cream)", borderRadius: 10, border: "1px dashed #EDE8E1" }}>
          <p style={{ margin: 0, fontSize: 14, color: "var(--navy)", fontWeight: 600 }}>Diary &mdash; coming next</p>
          <p style={{ margin: "6px 0 14px", fontSize: 12.5, color: "#7A8499" }}>
            Tenant-scoped diary view ships in a follow-up. In the meantime,
            open the full diary and filter for this tenant.
          </p>
          <Link href={`/diary?tenant=${id}`} style={{ display: "inline-block", padding: "8px 16px", borderRadius: 8, background: "var(--amber)", color: "var(--navy)", textDecoration: "none", fontWeight: 700, fontSize: 13 }}>
            Open diary &rarr;
          </Link>
        </div>
      )}
      {tab === "messages" && <MessagesTab tenantId={id} tenantName={tenant?.full_name} />}
      {tab === "ask" && <AskTab tenantId={id} />}
      {TABS.find(t => t.key === tab && 'template' in t) && (
        <DynamicFormTab tenantId={id} tenant={tenant!} template={(TABS.find(t => t.key === tab) as any).template} />
      )}
      </div>

      {/* 162 — FormsPanel (280px right rail) removed; see comment at import.
          Eviction Notice modal lives here as a sibling so the header-actions
          button can open it. */}
      {tenant && <EvictionNoticeModal tenant={tenant} open={evictionOpen} onClose={() => setEvictionOpen(false)} />}
    </div>
  );
}

/**
 * 157b — PackProgressStrip: the top strip on "Review & print pack", shown
 * above the SignupPackTab body. Reads the same two endpoints the pack
 * itself uses (/api/tenants/[id] for the tenant record, /api/tenants/[id]/forms
 * for the Reliance pack JSON, /api/files?entity=tenant for uploads) and
 * counts the slots three ways:
 *   · digitally filled (the form has been saved — paper never needed)
 *   · paper uploaded (a scanned copy is on file)
 *   · still outstanding
 * The "Print the full dossier" button mirrors the existing /tenants/[id]/print
 * route, kept big so it's the first thing on the final step of the wizard.
 */
function PackProgressStrip({ tenantId }: { tenantId: string }) {
  const [digital, setDigital] = useState<SignupDigitalCtx>({ tenant: null, pack: null });
  const [docNames, setDocNames] = useState<string[]>([]);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [tR, fR, filesR] = await Promise.all([
          fetch(`/api/tenants/${tenantId}`, { cache: "no-store" }),
          fetch(`/api/tenants/${tenantId}/forms`, { cache: "no-store" }),
          fetch(`/api/files?entity=tenant&id=${tenantId}`, { cache: "no-store" }),
        ]);
        const tenant = tR.ok ? await tR.json() : null;
        const forms = fR.ok ? ((await fR.json()) as Array<{ template_id?: string; data?: unknown }>) : [];
        const packRow = forms.find((f) => f.template_id === "reliance-intake-pack");
        const pack = packRow && packRow.data ? (packRow.data as SignupDigitalCtx["pack"]) : null;
        const files = filesR.ok ? ((await filesR.json()) as { items?: Array<{ kind?: string; blobId?: string; name?: string }> }) : { items: [] };
        const names = (files.items ?? [])
          .filter((f) => f.kind === "document" && f.blobId && typeof f.name === "string")
          .map((f) => f.name as string);
        if (alive) {
          setDigital({ tenant, pack });
          setDocNames(names);
        }
      } catch { /* non-fatal — strip just hides if load fails */ }
    })();
    return () => { alive = false; };
  }, [tenantId]);

  const ctx: SignupDigitalCtx = digital;
  const allSlots: SignupSlot[] = SIGNUP_SECTIONS.flatMap((s) => s.slots);
  const totalSlots = allSlots.length;
  const uploadedCount = allSlots.filter((sl) => docNames.some((n) => slotMatches(sl, n))).length;
  const digitalCount = allSlots.filter((sl) => slotCompleteDigitally(sl, ctx)).length;
  // A slot is "on file" either way; dedupe when a slot has BOTH a digital
  // save and an uploaded copy so the completion count can't exceed total.
  const onFileCount = allSlots.filter((sl) => slotCompleteDigitally(sl, ctx) || docNames.some((n) => slotMatches(sl, n))).length;
  const outstanding = Math.max(totalSlots - onFileCount, 0);

  return (
    <div
      style={{
        marginTop: 20,
        marginBottom: 16,
        padding: "14px 18px",
        borderRadius: 12,
        background: "var(--navy)",
        color: "#F8F4EF",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 16,
        flexWrap: "wrap",
      }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 4, flex: 1, minWidth: 260 }}>
        <strong style={{ fontSize: 14 }}>
          You&apos;ve completed {onFileCount} of {totalSlots} intake slots
        </strong>
        <span style={{ fontSize: 12, color: "#C7CFDD", fontFamily: "'JetBrains Mono', monospace" }}>
          {digitalCount} digital forms filled &middot; {uploadedCount} paper documents uploaded &middot; {outstanding} still outstanding
        </span>
      </div>
      <Link
        href={`/tenants/${tenantId}/print`}
        target="_blank"
        style={{
          padding: "10px 18px",
          borderRadius: 8,
          background: "var(--amber)",
          color: "var(--navy)",
          textDecoration: "none",
          fontWeight: 700,
          fontSize: 13,
          whiteSpace: "nowrap",
        }}
      >
        🖨 Print the full dossier
      </Link>
    </div>
  );
}

/**
 * 123 — CadenceChips: quarterly review due + wellbeing-check-due surfaces.
 * Reads /api/tenants/[id]/cadence-status. Renders nothing when neither
 * signal fires (healthy tenant, no chips, no noise).
 */
interface CadenceStatus {
  review:    { date: string | null; days_until: number | null; overdue: boolean; due_soon: boolean };
  wellbeing: { last_date: string | null; days_since: number | null; due: boolean; overdue: boolean };
}
function CadenceChips({ tenantId, onOpenSessions }: { tenantId: string; onOpenSessions: (kind?: "support_session" | "wellbeing_check") => void }) {
  const [cs, setCs] = useState<CadenceStatus | null>(null);
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const r = await fetch(`/api/tenants/${tenantId}/cadence-status`, { cache: "no-store" });
        if (!r.ok) return;
        const d = await r.json();
        if (alive && d) setCs(d);
      } catch { /* non-fatal */ }
    })();
    return () => { alive = false; };
  }, [tenantId]);

  if (!cs) return null;
  const showReview = cs.review.overdue || cs.review.due_soon;
  const showWellbeing = cs.wellbeing.due;
  if (!showReview && !showWellbeing) return null;

  return (
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
      {showReview && (
        <button
          type="button"
          onClick={() => onOpenSessions()}
          style={{
            padding: "6px 12px", borderRadius: 999, fontSize: 12.5, fontWeight: 700, cursor: "pointer",
            background: cs.review.overdue ? "#FDECEC" : "rgba(232,168,76,0.18)",
            color: cs.review.overdue ? "#B23434" : "#8A5A00",
            border: `1px solid ${cs.review.overdue ? "#F4B4B4" : "rgba(232,168,76,0.5)"}`,
          }}
        >
          {cs.review.overdue
            ? `⚠ Quarterly review overdue by ${Math.abs(cs.review.days_until!)} day${Math.abs(cs.review.days_until!) === 1 ? "" : "s"}`
            : `⏳ Quarterly review due in ${cs.review.days_until} day${cs.review.days_until === 1 ? "" : "s"}`}
        </button>
      )}
      {showWellbeing && (
        <button
          type="button"
          onClick={() => onOpenSessions("wellbeing_check")}
          style={{
            padding: "6px 12px", borderRadius: 999, fontSize: 12.5, fontWeight: 700, cursor: "pointer",
            background: cs.wellbeing.overdue ? "#FDECEC" : "rgba(232,168,76,0.18)",
            color: cs.wellbeing.overdue ? "#B23434" : "#8A5A00",
            border: `1px solid ${cs.wellbeing.overdue ? "#F4B4B4" : "rgba(232,168,76,0.5)"}`,
          }}
        >
          {cs.wellbeing.last_date
            ? `${cs.wellbeing.overdue ? "⚠" : "⏳"} Wellbeing check due — ${cs.wellbeing.days_since} days since last`
            : "⏳ Wellbeing check due — none on file"}
        </button>
      )}
    </div>
  );
}
