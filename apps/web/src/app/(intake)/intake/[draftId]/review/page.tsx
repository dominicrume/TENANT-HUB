/**
 * Step 3 — Staff review & confirm. Edit any field, then confirm: we compute the
 * canonical hash over the record (H4 anchor), record who/when, and advance to
 * the tenant verification portal.
 */
"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { RecordFields } from "../../../../../components/intake/RecordFields";
import { useIntakeSuggestions } from "../../../../../components/intake/useIntakeSuggestions";
import { normaliseDates, DATE_INPUT_FIELDS } from "../../../../../lib/date-input";
import { useAuth } from "../../../../../contexts/AuthContext";
import { hashRecord } from "../../../../../lib/hash";
import { TenantCreateSchema } from "@tenant-hub/validation";
import { canonicalSubset, type Draft } from "../../../../../lib/intake";
import { toast } from "../../../../../lib/toast";

export default function ReviewPage() {
  const { draftId } = useParams<{ draftId: string }>();
  const router = useRouter();
  const { profile, loading: authLoading } = useAuth();
  const [data, setData] = useState<Record<string, unknown>>({});
  // Everything else the draft carries (lead_id, unit_id…) rides along untouched — rewriting
  // machine_state from scratch here is what lost the lead on 2026-10-15.
  const [carried, setCarried] = useState<Record<string, unknown>>({});
  const [mode, setMode] = useState("manual");
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [validationErrors, setValidationErrors] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    const res = await fetch(`/api/drafts/${draftId}`, { cache: "no-store" });
    if (res.ok) {
      const d = (await res.json()) as Draft;
      // 117 — normalise any ISO-datetime date values into YYYY-MM-DD before
      // they land in form state. Without this, an intake whose draft was
      // ever prefilled from a tenant row (or an OCR extractor that wrote a
      // full ISO datetime) shows empty date inputs; staff then saves and
      // the schema's UkPastDateSchema rejects the null — the "save a new
      // tenant is failing" bug Rume reported 2026-12-03.
      const extracted = (d.machine_state?.extracted as Record<string, unknown>) ?? {};
      setData(normaliseDates(extracted, DATE_INPUT_FIELDS));
      setCarried((d.machine_state as unknown as Record<string, unknown>) ?? {});
      setMode(d.machine_state?.input_mode ?? "manual");
    }
    setLoaded(true);
  }, [draftId]);

  useEffect(() => {
    void load();
  }, [load]);

  // One shared hook — same filter/suggestions + room-availability guard as
  // extract and voice (102 → 104). fieldErrors.room_number blocks Confirm.
  const { suggestions, fieldErrors } = useIntakeSuggestions({
    data,
    setData,
    onUnitPicked: (unitId) => {
      setCarried((c) => {
        if (unitId === null) { const { unit_id: _drop, ...rest } = c; return rest; }
        return { ...c, unit_id: unitId };
      });
    },
  });

  async function confirm() {
    setBusy(true);
    setValidationErrors({});

    const formSchema = TenantCreateSchema.omit({ brand: true, entry_method: true });
    const parsed = formSchema.safeParse(data);
    
    if (!parsed.success) {
      const issues: Record<string, string> = {};
      parsed.error.issues.forEach((i) => {
        const key = i.path[0] as string;
        if (!issues[key]) issues[key] = i.message;
      });
      setValidationErrors(issues);
      setBusy(false);
      return;
    }

    // Check for duplicates
    try {
      const dupRes = await fetch('/api/intake/check-duplicates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nino: data.nino,
          mobile: data.mobile,
          email: data.email, // added 107 / B1 — email dedupe now caught at review, not silently at commit
        }),
      });

      if (dupRes.ok) {
        const { duplicates } = await dupRes.json();
        if (duplicates && Object.keys(duplicates).length > 0) {
          setValidationErrors(duplicates);
          setBusy(false);
          return;
        }
      }
    } catch (err) {
      console.error("Failed to check duplicates", err);
      // proceed anyway if the check fails?
      // better to let it fail or log it
    }

    const hash = await hashRecord(canonicalSubset(data));
    const res = await fetch(`/api/drafts/${draftId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        machine_state: {
          ...carried,
          input_mode: mode,
          extracted: data,
          confirmed_by: profile?.id,
          confirmed_at: new Date().toISOString(),
        },
        step: 3,
        canonical_hash: hash,
      }),
    });
    
    if (!res.ok) {
      // 127: was a blocking alert. The intake flow should never stop the
      // thought with an OS dialog.
      const body = await res.json().catch(() => null);
      toast.err(body?.error ?? "Could not save the draft — try again");
      setBusy(false);
      return;
    }
    
    router.push(`/intake/${draftId}/verify`);
  }

  if (!loaded || authLoading) {
    return (
      <div style={{ display: "flex", alignItems: "center", justifyContent: "center", minHeight: "200px", color: "var(--navy)" }}>
        Loading draft details...
      </div>
    );
  }

  return (
    <div>
      <h1 style={{ fontSize: "20px", fontWeight: 700, color: "var(--navy)", marginBottom: "6px" }}>Review &amp; confirm</h1>
      <p style={{ fontSize: "12px", color: "#7A8499", marginBottom: "16px" }}>
        Confirming as: <strong style={{ color: "var(--navy)" }}>{profile?.full_name || profile?.email || "—"}</strong> · {profile?.role?.replace("_", " ")}
      </p>

      <RecordFields
        data={data}
        onChange={(k, v) => setData((d) => ({ ...d, [k]: v }))}
        /* fieldErrors (from the hook, e.g. room-already-occupied) come first;
           server-side validationErrors win on conflict for the same field. */
        errors={{ ...fieldErrors, ...validationErrors }}
        suggestions={suggestions}
      />

      {/* Blockchain stamp preview */}
      <div style={{ marginTop: "18px", background: "rgba(124,58,237,0.06)", border: "1px solid rgba(124,58,237,0.25)", borderRadius: "10px", padding: "12px 14px", fontFamily: "'JetBrains Mono',monospace", fontSize: "12px", color: "#4B2E83" }}>
        <div>⛓ Will be recorded on confirm:</div>
        <div>Entered by: {profile?.full_name || profile?.email || "—"}</div>
        <div>Method: {mode}</div>
        <div>Hash preview: will be computed on confirm</div>
      </div>

      {Object.keys(validationErrors).length > 0 && (
        <div style={{ marginTop: "18px", padding: "12px", background: "#FEF2F2", border: "1px solid #F87171", borderRadius: "8px", color: "#B91C1C", fontSize: "14px" }}>
          <strong style={{ display: "block" }}>Please fix the errors highlighted above.</strong>
        </div>
      )}

      <div style={{ marginTop: "20px", display: "flex", justifyContent: "flex-end" }}>
        {/* Confirm is disabled while any hook-detected field error is unresolved —
            room already occupied, or room not on this property (104 / A3). The
            server-side check happens anyway, but the block here means a staff
            member can't reach /complete with a doomed submission. */}
        <button onClick={confirm} disabled={busy || Object.keys(fieldErrors).length > 0}
          style={{ minHeight: "56px", padding: "0 24px", borderRadius: "8px", border: "none", background: "var(--navy)", color: "#fff", fontWeight: 700, cursor: busy || Object.keys(fieldErrors).length > 0 ? "not-allowed" : "pointer", opacity: Object.keys(fieldErrors).length > 0 ? 0.6 : 1 }}>
          {busy ? "Confirming…" : "Confirm & Continue →"}
        </button>
      </div>
    </div>
  );
}
