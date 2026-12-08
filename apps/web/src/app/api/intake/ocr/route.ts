import { NextResponse } from "next/server";
import { complete, activeProvider } from "@tenant-hub/ai";
import { db, writeWithAudit } from "@tenant-hub/db";
import { getApiAuth } from "../../../../lib/api-auth";
import { toSafeErrorMessage } from "../../../../lib/safe-error";
import { materialiseUserAiKey, toCompleteUserKey } from "../../../../lib/user-ai-key";

/**
 * POST /api/intake/ocr — extract tenant fields from an uploaded form image.
 * Body: { image: dataUrl }. Uses the configured AI provider's text reasoning to
 * return a JSON object shaped like TenantCreate. Field-level confidence is
 * inferred (present = high). Returns { extracted, confidence }.
 *
 * NOTE: image OCR quality depends on the provider/model; without an AI key this
 * returns an empty extraction so the UI falls back to manual entry.
 */
export async function POST(req: Request) {
  const auth = await getApiAuth();
  if (!auth) return NextResponse.json({ error: "Unauthenticated" }, { status: 401 });

  if (activeProvider() === "none") {
    return NextResponse.json({ extracted: {}, confidence: {}, note: "No AI provider configured" });
  }

  const body = await req.json().catch(() => null);
  const text: string | undefined = body?.text;
  const image: string | undefined = body?.image;
  
  if (!text && !image) {
    return NextResponse.json({ extracted: {}, confidence: {}, note: "No text or image supplied" });
  }

  let prompt = `You are extracting fields from a UK supported-housing intake form.
From the provided document, return ONLY a JSON object with any of these keys you can find:
title, full_name, dob (YYYY-MM-DD), nino, nationality, date_entry_uk, address, postcode,
room_number, moved_in (YYYY-MM-DD), mobile, email, languages, benefit_type, benefit_frequency,
benefit_amount (number), nok_name, nok_relationship, nok_phone, nok_address, doctor, probation_officer.
Omit keys you cannot find. No commentary.`;

  if (text) {
    prompt += `\n\nFORM TEXT:\n${text}`;
  }

  // 130: BYOK — prefer the user's own AI key if they set one.
  const material = await materialiseUserAiKey(auth.actor.user_id);
  const userKey = material ? toCompleteUserKey(material) : undefined;

  try {
    const raw = await complete({ prompt, image, maxTokens: 700, userKey });
    const json = raw.replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
    const extracted = JSON.parse(json) as Record<string, unknown>;
    const confidence = Object.fromEntries(Object.keys(extracted).map((k) => [k, "high"]));
    
    const draftId: string | undefined = body?.draftId;
    if (draftId) {
      // 109 / F1 — the ORIGINAL code called writeWithAudit on `drafts` with
      // only the body-supplied draftId and no ownership check. Any
      // authenticated user could POST { draftId: <another user's draft> }
      // and overwrite their in-flight intake silently (pool bypasses RLS).
      // Same guard sibling routes use (/api/drafts/[id] PATCH, commit route).
      const owned = await db().query<{ machine_state: Record<string, unknown> | null }>(
        "SELECT machine_state FROM drafts WHERE id = $1 AND created_by = $2",
        [draftId, auth.actor.user_id],
      );
      if (!owned.rows[0]) {
        // 404 not 403 — don't leak whether that draftId exists for someone else.
        return NextResponse.json({ error: "Draft not found" }, { status: 404 });
      }
      // 109 / F21 — the ORIGINAL write passed `machine_state: { input_mode, extracted }`
      // which overwrites the whole jsonb column. That blew away any lead_id,
      // unit_id, signature and confirmed_at that lived on the draft (same
      // shape as the 2026-10-15 lost-lead incident; the client-side bug was
      // closed in 102, this server-side sibling was missed). Merge instead.
      const existing = (owned.rows[0].machine_state ?? {}) as Record<string, unknown>;
      await writeWithAudit({
        table: "drafts",
        action: "VERIFY",
        entry_method: "ocr",
        record: { id: draftId, machine_state: { ...existing, input_mode: "ocr", extracted } },
        user_id: auth.actor.user_id,
        user_name: auth.actor.user_name,
        user_role: auth.actor.user_role,
      });
    }

    return NextResponse.json({ extracted, confidence });
  } catch (err) {
    const message = toSafeErrorMessage(err, "Extraction failed");
    return NextResponse.json({ extracted: {}, confidence: {}, error: message }, { status: 200 });
  }
}
